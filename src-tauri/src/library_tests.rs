use std::fs;
use std::path::PathBuf;

use crate::library::{find_backlinks, list_library, search_library};

/// Removes the temporary test directory when the test ends, even on panic.
struct TestDir(PathBuf);

impl TestDir {
    fn new(name: &str) -> Self {
        let root = std::env::temp_dir().join(name);
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        Self(root)
    }

    fn path(&self) -> &std::path::Path {
        &self.0
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn write(dir: &std::path::Path, relative: &str, body: &str) -> PathBuf {
    let path = dir.join(relative);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    fs::write(&path, body).unwrap();
    path
}

/// canonical 形态的当前文档路径（AppState.current 存的正是它；纯逻辑层以入参为准）
fn canonical(path: &std::path::Path) -> PathBuf {
    dunce::canonicalize(path).unwrap()
}

fn rels(listing: &crate::library::LibraryListing) -> Vec<String> {
    listing.files.iter().map(|f| f.rel_path.clone()).collect()
}

#[test]
fn list_library_walker_skips_dot_dirs_node_modules_and_non_markdown() {
    let root = TestDir::new("vellum_library_list_test");
    write(root.path(), "a.md", "# a\n");
    write(root.path(), "notes/b.markdown", "b\n");
    write(root.path(), ".hidden/c.md", "c\n");
    write(root.path(), "node_modules/d.md", "d\n");
    write(root.path(), "readme.txt", "not markdown\n");
    write(root.path(), "assets/img.png", "fake\n");

    // 显式打开的文件夹本身即库根（不看标记）：root 入参直接是那个目录
    let listing = list_library(root.path(), false).unwrap();

    let files = rels(&listing);
    assert_eq!(files, vec!["a.md".to_string(), "notes/b.markdown".to_string()]);
    assert!(!listing.is_vault);
    assert_eq!(listing.root_name, root.path().file_name().unwrap().to_string_lossy());
    assert!(!listing.truncated);
}

#[test]
fn list_library_lists_whatever_root_it_is_given() {
    // 库根由 main.rs 从 Opened.library 供给（打开时由 find_library_root 定死）；
    // 纯逻辑层只管「给我什么根就遍历什么根」。标记祖先的选定在 document.rs
    // 单测里覆盖（find_library_root：8 级 / 主目录 / `.vellum` 优先）。
    let root = TestDir::new("vellum_library_vault_root_test");
    fs::create_dir_all(root.path().join(".obsidian")).unwrap();
    write(root.path(), "index.md", "# 索引\n");
    write(root.path(), "deep/sub/note.md", "n\n");

    let listing = list_library(root.path(), true).unwrap();

    assert!(listing.is_vault);
    assert_eq!(listing.root, root.path().to_string_lossy());
    assert_eq!(rels(&listing), vec!["deep/sub/note.md", "index.md"]);
}

#[test]
fn search_is_case_insensitive_ascii_and_cjk() {
    let root = TestDir::new("vellum_library_search_case_test");
    write(root.path(), "a.md", "Hello world\n你好世界\n");
    write(root.path(), "b.md", "nothing here\n");

    let ascii = search_library(root.path(), "hello").unwrap();
    assert_eq!(ascii.files.len(), 1);
    assert_eq!(ascii.files[0].matches.len(), 1);
    assert_eq!(ascii.files[0].matches[0].line, 1);

    let cjk = search_library(root.path(), "世界").unwrap();
    assert_eq!(cjk.files[0].matches[0].line, 2);
}

#[test]
fn search_case_folding_is_char_lowercase_not_unicode_folding() {
    let root = TestDir::new("vellum_library_search_fold_test");
    // 逐字符小写语义：ß 的小写仍是 ß（不折叠成 ss），SS 的大写反向也不展开。
    // 即「STRASSE 查 Straße」不命中（与前端 String.toLowerCase 同一套语义），
    // 但 ẞ（U+1E9E）→ ß 这类真·单字符小写照常命中。
    write(root.path(), "de.md", "Straße steht hier.\nFußball!\n");

    let no_fold = search_library(root.path(), "STRASSE").unwrap();
    assert!(no_fold.files.is_empty());

    let sharp = search_library(root.path(), "straße").unwrap();
    assert_eq!(sharp.files[0].matches[0].line, 1);

    let capital_sharp = search_library(root.path(), "STRAẞE").unwrap();
    assert_eq!(capital_sharp.files[0].matches[0].line, 1);
}

#[test]
fn search_snippet_indices_are_char_offsets_around_cjk() {
    let root = TestDir::new("vellum_library_search_cjk_test");
    // CJK 字符占 1 char / 3 byte：matchStart/matchLen 必须是 char 索引而非字节索引
    write(root.path(), "cjk.md", "前面全是中文填充字符，关键字在这里。\n");

    let result = search_library(root.path(), "关键字").unwrap();
    let m = &result.files[0].matches[0];
    let chars: Vec<char> = m.snippet.chars().collect();
    let hit: String = chars[m.match_start..m.match_start + m.match_len].iter().collect();
    assert_eq!(hit, "关键字");
    // 命中前字符数 ≤30，未触边界不加省略号
    assert!(!m.snippet.starts_with('…'));
}

#[test]
fn search_snippet_ellipsizes_when_window_is_cut() {
    let root = TestDir::new("vellum_library_search_ellipsis_test");
    let long_line = format!("{}needle{}", "x".repeat(80), "y".repeat(80));
    write(root.path(), "long.md", &format!("{long_line}\n"));

    let result = search_library(root.path(), "needle").unwrap();
    let m = &result.files[0].matches[0];
    assert!(m.snippet.starts_with('…'));
    assert!(m.snippet.ends_with('…'));
    // 前 30 + 命中 6 + 后 60 + 两个省略号 = 98 chars
    assert_eq!(m.snippet.chars().count(), 98);
}

#[test]
fn search_caps_at_twenty_per_file() {
    let root = TestDir::new("vellum_library_search_cap_file_test");
    let body: String = (0..30).map(|_| "hit here\n").collect();
    write(root.path(), "many.md", &body);

    let result = search_library(root.path(), "hit").unwrap();
    assert_eq!(result.files[0].matches.len(), 20);
    assert!(!result.truncated);
}

#[test]
fn search_caps_at_three_hundred_total_and_marks_truncated() {
    let root = TestDir::new("vellum_library_search_cap_total_test");
    // 25 篇 × 20 行命中 → 单文件帽 20，全库帽 300（第 16 篇起截断）
    for i in 0..25 {
        write(
            root.path(),
            &format!("f{i:02}.md"),
            &(0..20).map(|_| "hit\n").collect::<String>(),
        );
    }

    let result = search_library(root.path(), "hit").unwrap();
    let total: usize = result.files.iter().map(|f| f.matches.len()).sum();
    assert_eq!(total, 300);
    assert!(result.truncated);
    assert_eq!(result.files.len(), 15);
}

#[test]
fn search_total_cap_stops_mid_file_and_counts_exactly_300() {
    let root = TestDir::new("vellum_library_search_cap_exact_test");
    for i in 0..14 {
        write(
            root.path(),
            &format!("f{i:02}.md"),
            &(0..20).map(|_| "hit\n").collect::<String>(),
        );
    }
    write(
        root.path(),
        "f14.md",
        &(0..19).map(|_| "hit\n").collect::<String>(),
    );
    write(
        root.path(),
        "f15.md",
        &(0..20).map(|_| "hit\n").collect::<String>(),
    );

    let result = search_library(root.path(), "hit").unwrap();
    let total: usize = result.files.iter().map(|f| f.matches.len()).sum();
    assert_eq!(total, 300);
    assert!(result.truncated);
    assert_eq!(result.files.len(), 16);
    assert_eq!(result.files[15].matches.len(), 1);
}

#[test]
fn search_global_quota_bounds_hits_within_a_single_line() {
    let root = TestDir::new("vellum_library_search_quota_line_test");
    for i in 0..14 {
        write(
            root.path(),
            &format!("f{i:02}.md"),
            &(0..20).map(|_| "hit\n").collect::<String>(),
        );
    }
    write(
        root.path(),
        "f14.md",
        &(0..17).map(|_| "hit\n").collect::<String>(),
    );
    write(root.path(), "f15.md", "hit hit hit hit hit\nhit\n");

    let result = search_library(root.path(), "hit").unwrap();
    let total: usize = result.files.iter().map(|f| f.matches.len()).sum();
    assert_eq!(total, 300);
    assert!(result.truncated);
    let last = result.files.last().unwrap();
    assert_eq!(last.rel_path, "f15.md");
    assert_eq!(last.matches.len(), 3);
    assert!(last.matches.iter().all(|m| m.line == 1));
}

#[test]
fn search_dense_single_line_still_capped_at_twenty() {
    let root = TestDir::new("vellum_library_search_dense_line_test");
    write(root.path(), "dense.md", &"x".repeat(100));

    let result = search_library(root.path(), "x").unwrap();
    assert_eq!(result.files[0].matches.len(), 20);
    assert!(!result.truncated);
}

#[test]
fn search_dense_long_line_keeps_full_snippet_boundaries() {
    let root = TestDir::new("vellum_library_dense_long_snippet_test");
    write(root.path(), "long.md", &format!("{}\t𠀀\r\n", "x".repeat(1024 * 1024)));
    let result = search_library(root.path(), "XX").unwrap();
    let matches = &result.files[0].matches;
    assert_eq!(matches.len(), 20);
    for (index, hit) in matches.iter().enumerate() {
        assert_eq!(hit.match_start, index);
        assert_eq!(hit.match_len, 2);
        assert!(hit.snippet.ends_with('…'));
        assert_eq!(hit.snippet.chars().count(), index + 2 + 60 + 1);
    }
}

#[test]
fn search_overlapping_hits_are_all_reported() {
    let root = TestDir::new("vellum_library_search_overlap_test");
    write(root.path(), "o.md", "aaaa\n");

    let result = search_library(root.path(), "aa").unwrap();
    let matches = &result.files[0].matches;
    assert_eq!(matches.len(), 3);
    assert_eq!(
        matches.iter().map(|m| m.match_start).collect::<Vec<_>>(),
        vec![0, 1, 2]
    );
}

#[test]
fn search_per_char_lowercase_preserves_expansion_semantics() {
    let root = TestDir::new("vellum_library_search_expand_test");
    write(root.path(), "u.md", "İx i\u{307}x Stra\u{1E9E}e\n");

    let dotted = search_library(root.path(), "i\u{307}").unwrap();
    let m = &dotted.files[0].matches[0];
    assert_eq!(dotted.files[0].matches.len(), 1);
    let chars: Vec<char> = m.snippet.chars().collect();
    let hit: String = chars[m.match_start..m.match_start + m.match_len].iter().collect();
    assert_eq!(hit, "i\u{307}");
    assert_eq!(chars[m.match_start - 1], ' ');

    let capital_dotted = search_library(root.path(), "İ").unwrap();
    let m = &capital_dotted.files[0].matches[0];
    assert_eq!(capital_dotted.files[0].matches.len(), 1);
    let chars: Vec<char> = m.snippet.chars().collect();
    let hit: String = chars[m.match_start..m.match_start + m.match_len].iter().collect();
    assert_eq!(hit, "İ");

    let sharp = search_library(root.path(), "straße").unwrap();
    let m = &sharp.files[0].matches[0];
    let chars: Vec<char> = m.snippet.chars().collect();
    let hit: String = chars[m.match_start..m.match_start + m.match_len].iter().collect();
    assert_eq!(hit, "Straẞe");
}

#[test]
fn search_snippet_offsets_count_chars_past_supplementary_codepoints() {
    let root = TestDir::new("vellum_library_search_supplementary_test");
    write(root.path(), "s.md", "𠀀𠀁 needle 𠀂\n");

    let result = search_library(root.path(), "needle").unwrap();
    let m = &result.files[0].matches[0];
    let chars: Vec<char> = m.snippet.chars().collect();
    let hit: String = chars[m.match_start..m.match_start + m.match_len].iter().collect();
    assert_eq!(hit, "needle");
    assert_eq!(m.match_start, 3);
}

#[test]
fn search_empty_query_and_oversized_query() {
    let root = TestDir::new("vellum_library_search_edge_test");
    write(root.path(), "a.md", "content\n");

    assert!(search_library(root.path(), "   ").unwrap().files.is_empty());
    assert!(search_library(root.path(), "").unwrap().files.is_empty());

    let long = "x".repeat(201);
    assert!(search_library(root.path(), &long).is_err());
    let exact = "x".repeat(200);
    assert!(search_library(root.path(), &exact).is_ok());
}

#[test]
fn backlinks_finds_alias_fragment_embed_and_md_suffix() {
    let root = TestDir::new("vellum_library_backlinks_test");
    write(root.path(), "current.md", "# 本篇\n");
    write(
        root.path(),
        "a.md",
        "见 [[current|本篇]] 与 [[current#开头]]。\n",
    );
    write(root.path(), "b.md", "嵌入 ![[current]] 与 [[current.md]]。\n");
    write(root.path(), "c.md", "无关 [[other]] 笔记。\n");
    let current = canonical(&root.path().join("current.md"));

    let backlinks = find_backlinks(root.path(), &current).unwrap();

    let found: Vec<&str> = backlinks.iter().map(|f| f.rel_path.as_str()).collect();
    assert_eq!(found, vec!["a.md", "b.md"]);
    assert_eq!(backlinks[0].snippets.len(), 1);
    assert_eq!(backlinks[0].snippets[0].line, 1);
}

#[test]
fn backlinks_ignores_fenced_code_and_excludes_self() {
    let root = TestDir::new("vellum_library_backlinks_fence_test");
    // 当前文档自己也链自己：自引不算反链
    write(root.path(), "current.md", "见 [[current]] 自己。\n");
    write(
        root.path(),
        "code.md",
        "```md\n[[current]] 在围栏里\n```\n\n[[current]] 在围栏外\n~~~\n[[current]] 波浪围栏\n~~~\n",
    );
    let current = canonical(&root.path().join("current.md"));

    let backlinks = find_backlinks(root.path(), &current).unwrap();

    assert_eq!(backlinks.len(), 1);
    assert_eq!(backlinks[0].rel_path, "code.md");
    // 只有「围栏外」那一行（第 5 行）
    assert_eq!(backlinks[0].snippets.len(), 1);
    assert_eq!(backlinks[0].snippets[0].line, 5);
}

#[test]
fn backlinks_slash_target_requires_path_suffix() {
    let root = TestDir::new("vellum_library_backlinks_slash_test");
    // 库根必须有 .obsidian：否则库根退化为文档目录（x/sub），链接文件根本不在库内
    fs::create_dir_all(root.path().join(".obsidian")).unwrap();
    // 当前文档 rel = x/sub/a.md → noext = x/sub/a
    write(root.path(), "x/sub/a.md", "# a\n");
    write(root.path(), "ok.md", "见 [[sub/a]] 与 [[x/sub/a]]。\n");
    // other/a 以 a 结尾但不是 x/sub/a 的后缀——不命中
    write(root.path(), "no.md", "见 [[other/a]] 与 [[z/other/a]]。\n");
    let current = canonical(&root.path().join("x/sub/a.md"));

    let backlinks = find_backlinks(root.path(), &current).unwrap();

    assert_eq!(backlinks.len(), 1);
    assert_eq!(backlinks[0].rel_path, "ok.md");
    // 两条命中目标在同一行：该行只计一条摘录
    assert_eq!(backlinks[0].snippets.len(), 1);
}

#[test]
fn backlinks_slash_target_requires_segment_boundary() {
    let root = TestDir::new("vellum_library_backlinks_boundary_test");
    fs::create_dir_all(root.path().join(".obsidian")).unwrap();
    // rel = xsub/a.md → noext = xsub/a：ends_with("sub/a") 裸比会误中，
    // 段边界判据（「== 目标」或「以 /目标 结尾」）下必须不命中
    write(root.path(), "xsub/a.md", "# a\n");
    write(root.path(), "bad.md", "见 [[sub/a]]。\n");
    let current = canonical(&root.path().join("xsub/a.md"));

    let backlinks = find_backlinks(root.path(), &current).unwrap();
    assert!(backlinks.is_empty());

    // 对照：目标恰好等于完整相对路径（库根直放）与真·目录后缀都该命中
    write(root.path(), "sub/a.md", "# a 根版\n");
    write(root.path(), "good1.md", "见 [[sub/a]] 根版。\n");
    write(root.path(), "good2.md", "见 [[x/sub/a]]。\n");
    write(root.path(), "x/sub/b.md", "# b\n");
    let current_root = canonical(&root.path().join("sub/a.md"));
    let root_hits = find_backlinks(root.path(), &current_root).unwrap();
    assert_eq!(
        root_hits.iter().map(|f| f.rel_path.as_str()).collect::<Vec<_>>(),
        vec!["bad.md", "good1.md"]
    );
}

#[test]
fn backlinks_snippets_cap_at_five_per_file() {
    let root = TestDir::new("vellum_library_backlinks_cap_test");
    write(root.path(), "current.md", "# 本篇\n");
    let body: String = (1..=8).map(|i| format!("第{i}行链 [[current]]\n")).collect();
    write(root.path(), "ref.md", &body);
    let current = canonical(&root.path().join("current.md"));

    let backlinks = find_backlinks(root.path(), &current).unwrap();
    assert_eq!(backlinks.len(), 1);
    assert_eq!(backlinks[0].snippets.len(), 5);
    assert_eq!(backlinks[0].snippets[0].line, 1);
    assert_eq!(backlinks[0].snippets[4].line, 5);
}
