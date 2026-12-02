use std::fs;
use std::path::PathBuf;

use crate::document::{
    load_markdown_file, resolve_asset_to_data_url, resolve_local_asset_path,
    resolve_local_asset_path_with_root, AssetRef, LoadedDocument,
};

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

#[test]
fn loaded_document_always_serializes_wikilinks() {
    let doc = LoadedDocument {
        path: "C:/notes/a.md".to_string(),
        file_name: "a.md".to_string(),
        parent_path: "C:/notes".to_string(),
        markdown: String::new(),
        library: None,
        wikilinks: std::collections::HashMap::new(),
    };
    let value = serde_json::to_value(&doc).unwrap();
    assert_eq!(value["wikilinks"], serde_json::json!({}));
}

#[test]
fn load_markdown_file_reads_utf8_content() {
    let root = TestDir::new("kami_md_viewer_load_test");
    let file = root.path().join("note.md");
    fs::write(&file, "# 标题\n\n正文").unwrap();

    let doc = load_markdown_file(&file).unwrap();

    assert_eq!(doc.file_name, "note.md");
    assert_eq!(doc.parent_path, root.path().to_string_lossy());
    assert_eq!(doc.markdown, "# 标题\n\n正文");
}

#[test]
fn load_markdown_file_accepts_uppercase_extension() {
    let root = TestDir::new("kami_md_viewer_upper_ext_test");
    let file = root.path().join("NOTE.MD");
    fs::write(&file, "# Upper").unwrap();

    let doc = load_markdown_file(&file).unwrap();

    assert_eq!(doc.file_name, "NOTE.MD");
    assert_eq!(doc.markdown, "# Upper");
}

#[test]
fn load_markdown_file_rejects_non_markdown_files() {
    let root = TestDir::new("kami_md_viewer_ext_test");
    let file = root.path().join("note.txt");
    fs::write(&file, "# Title").unwrap();

    let result = load_markdown_file(&file);
    assert!(result.is_err());
    assert!(result.unwrap_err().contains("Not a Markdown file"));
}

#[test]
fn load_markdown_file_rejects_missing_file() {
    let root = TestDir::new("kami_md_viewer_missing_test");
    let file = root.path().join("does-not-exist.md");

    let result = load_markdown_file(&file);
    assert!(result.is_err());
    assert!(result.unwrap_err().contains("Cannot open file"));
}

#[test]
fn load_markdown_file_rejects_non_utf8_content() {
    let root = TestDir::new("kami_md_viewer_non_utf8_test");
    let file = root.path().join("binary.md");
    fs::write(&file, [0xff, 0xfe, 0x00, 0x01]).unwrap();

    let result = load_markdown_file(&file);
    assert!(result.is_err());
    assert!(result.unwrap_err().contains("Cannot read UTF-8 Markdown"));
}

#[test]
fn resolve_local_asset_path_uses_anchor_directory() {
    let root = TestDir::new("kami_md_viewer_asset_test");
    let assets = root.path().join("assets");
    fs::create_dir_all(&assets).unwrap();
    let image = assets.join("demo.gif");
    fs::write(&image, b"gif").unwrap();

    let resolved = resolve_local_asset_path(root.path(), "assets/demo.gif").unwrap();

    assert_eq!(
        resolved,
        AssetRef::Local(dunce::canonicalize(&image).unwrap())
    );
}

#[test]
fn resolve_local_asset_path_keeps_remote_urls_unchanged() {
    let anchor = std::env::temp_dir();

    let resolved = resolve_local_asset_path(&anchor, "https://example.com/a.png").unwrap();

    assert_eq!(
        resolved,
        AssetRef::Remote("https://example.com/a.png".to_string())
    );
}

#[test]
fn resolve_local_asset_path_allows_sibling_relative_image() {
    let root = TestDir::new("kami_md_viewer_sibling_asset_test");
    let reports = root.path().join("reports");
    let report_assets = root.path().join("report_assets");
    fs::create_dir_all(&reports).unwrap();
    fs::create_dir_all(&report_assets).unwrap();
    let image = report_assets.join("pic.png");
    fs::write(&image, b"png").unwrap();

    let resolved = resolve_local_asset_path(&reports, "../report_assets/pic.png").unwrap();

    assert_eq!(
        resolved,
        AssetRef::Local(dunce::canonicalize(&image).unwrap())
    );
}

#[test]
fn resolve_local_asset_path_rejects_excessive_parent_traversal() {
    let root = TestDir::new("kami_md_viewer_excessive_traversal_test");
    let deep = root.path().join("a").join("b").join("c").join("d");
    fs::create_dir_all(&deep).unwrap();
    let secret = root.path().join("secret.png");
    fs::write(&secret, b"png").unwrap();

    let resolved = resolve_local_asset_path(&deep, "../../../../secret.png");
    assert!(resolved.is_err());
    assert!(resolved
        .unwrap_err()
        .contains("too many parent segments"));
}

#[test]
fn resolve_local_asset_path_enforces_library_root_boundary() {
    let outer = TestDir::new("kami_md_viewer_lib_boundary_test");
    let vault = outer.path().join("vault");
    let notes = vault.join("notes");
    let assets = vault.join("assets");
    fs::create_dir_all(&notes).unwrap();
    fs::create_dir_all(&assets).unwrap();
    let inside = assets.join("pic.png");
    let outside = outer.path().join("outside.png");
    fs::write(&inside, b"png").unwrap();
    fs::write(&outside, b"png").unwrap();

    let ok = resolve_local_asset_path_with_root(&notes, Some(&vault), "../assets/pic.png").unwrap();
    assert_eq!(ok, AssetRef::Local(dunce::canonicalize(&inside).unwrap()));

    let err = resolve_local_asset_path_with_root(&notes, Some(&vault), "../../outside.png");
    assert!(err.is_err());
    assert!(err.unwrap_err().contains("escapes the Markdown directory"));
}

#[test]
fn resolve_local_asset_path_rejects_traversal() {
    let root = TestDir::new("kami_md_viewer_traversal_test");
    let docs = root.path().join("a").join("b").join("c").join("docs");
    fs::create_dir_all(&docs).unwrap();
    let markdown = docs.join("note.md");
    let secret = root.path().join("secret.png");
    fs::write(&markdown, "![demo](../../../../secret.png)").unwrap();
    fs::write(&secret, b"png").unwrap();

    let resolved = resolve_local_asset_path(&docs, "../../../../secret.png");
    assert!(resolved.is_err());
    assert!(resolved
        .unwrap_err()
        .contains("escapes the Markdown directory"));
}

#[test]
fn resolve_local_asset_path_rejects_percent_encoded_traversal() {
    let root = TestDir::new("kami_md_viewer_pct_traversal_test");
    let docs = root.path().join("docs");
    fs::create_dir_all(&docs).unwrap();
    let secret = root.path().join("secret.png");
    fs::write(&secret, b"png").unwrap();

    let resolved = resolve_local_asset_path(&docs, "..%2Fsecret.png");
    assert!(resolved.is_err());
    assert!(resolved
        .unwrap_err()
        .contains("escapes the Markdown directory"));
}

#[test]
fn resolve_local_asset_path_rejects_absolute_outside_directory() {
    let root = TestDir::new("kami_md_viewer_absolute_test");
    let outside = TestDir::new("kami_md_viewer_outside");
    let image = outside.path().join("secret.png");
    fs::write(&image, b"png").unwrap();

    let resolved = resolve_local_asset_path(root.path(), image.to_string_lossy().as_ref());
    assert!(resolved.is_err());
}

#[test]
fn resolve_local_asset_path_rejects_non_image_files() {
    let root = TestDir::new("kami_md_viewer_non_image_test");
    let docs = root.path().join("docs");
    fs::create_dir_all(&docs).unwrap();
    let secret_txt = root.path().join("secret.txt");
    let dot_env = root.path().join(".env");
    fs::write(&secret_txt, b"secret").unwrap();
    fs::write(&dot_env, b"KEY=VAL").unwrap();

    let err1 = resolve_local_asset_path(&docs, "../secret.txt");
    assert!(err1.is_err());
    assert!(err1.unwrap_err().contains("Unsupported asset file type"));

    let err2 = resolve_local_asset_path(&docs, "../.env");
    assert!(err2.is_err());
    assert!(err2.unwrap_err().contains("Unsupported asset file type"));
}

#[test]
fn resolve_local_asset_path_strips_query_and_fragment() {
    let root = TestDir::new("kami_md_viewer_query_fragment_test");
    let reports = root.path().join("reports");
    let report_assets = root.path().join("report_assets");
    fs::create_dir_all(&reports).unwrap();
    fs::create_dir_all(&report_assets).unwrap();
    let image = report_assets.join("pic.png");
    fs::write(&image, b"png").unwrap();

    let resolved = resolve_local_asset_path(&reports, "../report_assets/pic.png?v=1#light").unwrap();
    assert_eq!(
        resolved,
        AssetRef::Local(dunce::canonicalize(&image).unwrap())
    );
}

#[test]
fn resolve_asset_to_data_url_returns_base64_for_local_image() {
    let root = TestDir::new("kami_md_viewer_data_url_test");
    let assets = root.path().join("assets");
    fs::create_dir_all(&assets).unwrap();
    let image = assets.join("demo.gif");
    fs::write(&image, b"GIF89a").unwrap();

    let resolved = resolve_asset_to_data_url(root.path(), "assets/demo.gif").unwrap();

    assert!(resolved.starts_with("data:image/gif;base64,"));
}

#[test]
fn resolve_asset_to_data_url_keeps_remote_urls_unchanged() {
    let anchor = std::env::temp_dir();

    let resolved = resolve_asset_to_data_url(&anchor, "https://example.com/a.png").unwrap();

    assert_eq!(resolved, "https://example.com/a.png");
}

#[test]
fn resolve_asset_to_data_url_keeps_data_urls_unchanged() {
    let anchor = std::env::temp_dir();

    let resolved = resolve_asset_to_data_url(&anchor, "data:image/png;base64,abc").unwrap();

    assert_eq!(resolved, "data:image/png;base64,abc");
}

mod save_tests {
    use super::*;
    use crate::document::{
        check_save_gates, save_markdown_file, save_temp_path, MAX_FILE_SIZE_BYTES,
    };

    fn write_markdown(dir: &TestDir, name: &str, body: &str) -> PathBuf {
        let path = dir.path().join(name);
        fs::write(&path, body).unwrap();
        path
    }

    fn temp_leftovers(dir: &TestDir) -> Vec<String> {
        fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .filter(|name| name.contains("vellum-tmp"))
            .collect()
    }

    #[test]
    fn writes_content_and_reports_size() {
        let dir = TestDir::new("vellum_save_write");
        let path = write_markdown(&dir, "a.md", "旧内容\n");

        let outcome = save_markdown_file(&path, "新内容\n").unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "新内容\n");
        assert_eq!(outcome.bytes_written, "新内容\n".len());
        assert_eq!(
            outcome.path,
            dunce::canonicalize(&path).unwrap().to_string_lossy()
        );
    }

    #[test]
    fn preserves_crlf_line_endings() {
        let dir = TestDir::new("vellum_save_crlf");
        let path = write_markdown(&dir, "b.md", "第一行\r\n第二行\r\n");

        save_markdown_file(&path, "甲\n乙\n").unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "甲\r\n乙\r\n");
    }

    #[test]
    fn does_not_introduce_crlf_into_lf_files() {
        let dir = TestDir::new("vellum_save_lf");
        let path = write_markdown(&dir, "c.md", "一行\n二行\n");

        save_markdown_file(&path, "甲\n乙\n").unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "甲\n乙\n");
    }

    #[test]
    fn does_not_double_convert_crlf_content() {
        let dir = TestDir::new("vellum_save_crlf_roundtrip");
        let path = write_markdown(&dir, "g.md", "一\r\n二\r\n");

        // 前端 textarea 归一后应给 LF，但即便给出 CRLF 也不得变成 \r\r\n
        save_markdown_file(&path, "甲\r\n乙\r\n").unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "甲\r\n乙\r\n");
    }

    #[test]
    fn preserves_utf8_bom() {
        let dir = TestDir::new("vellum_save_bom");
        let path = write_markdown(&dir, "d.md", "\u{FEFF}原文\n");

        save_markdown_file(&path, "\u{FEFF}改后\n").unwrap();

        assert!(fs::read_to_string(&path).unwrap().starts_with('\u{FEFF}'));
    }

    #[test]
    fn rejects_non_markdown_extension() {
        let dir = TestDir::new("vellum_save_ext");
        let path = write_markdown(&dir, "e.txt", "x\n");

        let error = save_markdown_file(&path, "y\n").unwrap_err();

        assert!(error.contains("Not a Markdown file"), "{error}");
        assert_eq!(fs::read_to_string(&path).unwrap(), "x\n");
        assert!(temp_leftovers(&dir).is_empty());
    }

    #[test]
    fn rejects_oversized_content_without_touching_the_file() {
        let dir = TestDir::new("vellum_save_oversize");
        let path = write_markdown(&dir, "h.md", "原文\n");
        let oversized = "a".repeat((MAX_FILE_SIZE_BYTES + 1) as usize);

        let error = save_markdown_file(&path, &oversized).unwrap_err();

        assert!(error.contains("content too large"), "{error}");
        assert_eq!(fs::read_to_string(&path).unwrap(), "原文\n");
        assert!(temp_leftovers(&dir).is_empty(), "{error}");
    }

    #[test]
    fn leaves_no_temp_file_behind() {
        let dir = TestDir::new("vellum_save_temp");
        let path = write_markdown(&dir, "f.md", "x\n");

        save_markdown_file(&path, "y\n").unwrap();

        let leftovers = temp_leftovers(&dir);
        assert!(leftovers.is_empty(), "残留临时文件: {leftovers:?}");
    }

    #[test]
    fn rejects_save_when_existing_content_cannot_be_read() {
        let dir = TestDir::new("vellum_save_unreadable");
        let path = write_markdown(&dir, "n.md", "原文\n");
        // 真机上「读旧内容失败」唯一可达的构造：文档加载后文件被外部进程改成非 UTF-8。
        // 此时读失败（InvalidData）而 rename 只需 DELETE 权限仍可能成功 ⇒ 若降级为 LF
        // 会把 CRLF 文档整篇翻新。这里锁定「拒绝保存」这个方向。
        let invalid_utf8 = [0x23u8, 0x20, 0xFF, 0xFE];
        fs::write(&path, invalid_utf8).unwrap();

        let error = save_markdown_file(&path, "新内容\n").unwrap_err();

        assert!(error.contains("Cannot read existing document"), "{error}");
        assert_eq!(fs::read(&path).unwrap(), invalid_utf8, "原文件不得被改写");
        assert!(temp_leftovers(&dir).is_empty());
    }

    #[test]
    fn temp_path_is_unique_per_call_and_stays_next_to_the_target() {
        let dir = TestDir::new("vellum_save_temp_unique");
        let canonical = dunce::canonicalize(write_markdown(&dir, "u.md", "x\n")).unwrap();

        let mut seen = std::collections::HashSet::new();
        for _ in 0..256 {
            let temp = save_temp_path(&canonical).unwrap();

            assert_eq!(temp.parent(), canonical.parent());
            assert_ne!(temp, canonical);
            let name = temp.file_name().unwrap().to_string_lossy().to_string();
            assert!(name.starts_with(".u.md."), "{name}");
            assert!(name.ends_with(".vellum-tmp"), "{name}");
            assert!(seen.insert(temp), "临时路径重复（并发保存会互踩）: {name}");
        }
    }

    #[test]
    fn gate_rejects_path_that_is_not_the_current_document() {
        let dir = TestDir::new("vellum_save_gate_path");
        let path = write_markdown(&dir, "i.md", "x\n");
        let canonical = dunce::canonicalize(&path).unwrap();
        let other = dunce::canonicalize(write_markdown(&dir, "j.md", "y\n")).unwrap();

        let error = check_save_gates(Some(other.as_path()), &canonical, false).unwrap_err();

        assert!(error.contains("currently loaded document"), "{error}");
    }

    #[test]
    fn gate_rejects_when_no_document_is_loaded() {
        let dir = TestDir::new("vellum_save_gate_none");
        let canonical = dunce::canonicalize(write_markdown(&dir, "k.md", "x\n")).unwrap();

        let error = check_save_gates(None, &canonical, false).unwrap_err();

        assert!(error.contains("currently loaded document"), "{error}");
    }

    #[test]
    fn gate_rejects_while_a_live_mdlog_sidecar_exists() {
        let dir = TestDir::new("vellum_save_gate_mdlog");
        let path = write_markdown(&dir, "l.md", "x\n");
        let canonical = dunce::canonicalize(&path).unwrap();
        let now = 1_000_000u64;
        let sidecar = crate::watcher::sidecar_path_for(&canonical);
        fs::write(
            &sidecar,
            r#"{"pid": 4321, "lastWriteAt": 1000000, "heartbeatAt": 1000000}"#,
        )
        .unwrap();

        // 与 read_mdlog_state 命令同一判定链：进程存活 + 心跳未超时 ⇒ 记录中
        let mdlog_active = crate::widget::read_mdlog_state_from_path(
            Some(&canonical),
            &|_pid: u32| true,
            now,
        )
        .is_some();
        assert!(mdlog_active, "前置条件：存活 sidecar 必须判定为记录中");

        let error = check_save_gates(Some(&canonical), &canonical, mdlog_active).unwrap_err();

        assert!(error.contains("mdlog 记录中"), "{error}");
    }

    #[test]
    fn gate_allows_current_document_without_mdlog_record() {
        let dir = TestDir::new("vellum_save_gate_ok");
        let canonical = dunce::canonicalize(write_markdown(&dir, "m.md", "x\n")).unwrap();

        assert!(check_save_gates(Some(&canonical), &canonical, false).is_ok());
    }
}

mod wikilink_tests {
    use super::*;
    use crate::document::{build_basename_index, resolve_wikilink_map};
    use std::collections::HashMap;

    /// 建一篇笔记（自动补目录）并返回路径。
    fn write(dir: &std::path::Path, relative: &str, body: &str) -> PathBuf {
        let path = dir.join(relative);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(&path, body).unwrap();
        path
    }

    /// 库根（含 `.obsidian`）+ 一篇文档；返回 (test_dir, 文档路径)。
    fn vault(name: &str) -> (TestDir, PathBuf) {
        let root = TestDir::new(name);
        fs::create_dir_all(root.path().join(".obsidian")).unwrap();
        let doc = write(root.path(), "index.md", "# 索引\n");
        (root, doc)
    }

    fn resolve(from: &std::path::Path, targets: &[&str]) -> HashMap<String, Option<String>> {
        let owned: Vec<String> = targets.iter().map(|target| target.to_string()).collect();
        let index = from
            .parent()
            .and_then(crate::document::find_library_root)
            .map(|(root, _)| build_basename_index(&root));
        resolve_wikilink_map(from, &owned, index.as_ref())
    }

    fn path_of(map: &HashMap<String, Option<String>>, target: &str) -> Option<String> {
        map.get(target).cloned().flatten()
    }

    fn canonical(path: &std::path::Path) -> String {
        dunce::canonicalize(path).unwrap().to_string_lossy().to_string()
    }

    #[test]
    fn resolves_exact_relative_path_below_the_document_directory() {
        let (root, doc) = vault("vellum_wikilink_exact");
        let note = write(root.path(), "sibling.md", "# 兄弟\n");

        let map = resolve(&doc, &["sibling"]);

        assert_eq!(path_of(&map, "sibling"), Some(canonical(&note)));
    }

    #[test]
    fn appends_md_and_markdown_extensions() {
        let (root, doc) = vault("vellum_wikilink_ext");
        let md = write(root.path(), "notes/alpha.md", "a\n");
        let markdown = write(root.path(), "notes/beta.markdown", "b\n");

        let map = resolve(&doc, &["notes/alpha", "notes/beta"]);

        assert_eq!(path_of(&map, "notes/alpha"), Some(canonical(&md)));
        assert_eq!(path_of(&map, "notes/beta"), Some(canonical(&markdown)));
    }

    #[test]
    fn accepts_targets_that_already_carry_an_extension() {
        let (root, doc) = vault("vellum_wikilink_explicit_ext");
        let note = write(root.path(), "wiki/gamma.md", "g\n");

        let map = resolve(&doc, &["wiki/gamma.md", "wiki/gamma.markdown"]);

        assert_eq!(path_of(&map, "wiki/gamma.md"), Some(canonical(&note)));
        assert_eq!(path_of(&map, "wiki/gamma.markdown"), None);
    }

    #[test]
    fn walks_up_to_an_ancestor_directory() {
        let (root, _) = vault("vellum_wikilink_ancestor");
        let deep = write(root.path(), "wiki/concepts/deep.md", "d\n");
        let sibling = write(root.path(), "wiki/x.md", "x\n");

        // 目标写的是「相对库根」的路径：从 wiki/concepts/ 起逐级向上，在 wiki/ 命中 x，
        // 在库根命中 wiki/x.md
        let map = resolve(&deep, &["x", "wiki/x"]);

        assert_eq!(path_of(&map, "x"), Some(canonical(&sibling)));
        assert_eq!(path_of(&map, "wiki/x"), Some(canonical(&sibling)));
    }

    #[test]
    fn falls_back_to_a_unique_basename_in_the_vault() {
        let (root, _) = vault("vellum_wikilink_basename");
        let deep = write(root.path(), "wiki/concepts/deep.md", "d\n");
        let entity = write(root.path(), "wiki/entities/firecrawl.md", "f\n");

        // `wiki/entities/firecrawl` 相对任何祖先目录都不存在，只有唯一 basename 兜底能命中
        let map = resolve(&deep, &["firecrawl", "wiki/entities/firecrawl"]);

        assert_eq!(path_of(&map, "firecrawl"), Some(canonical(&entity)));
        assert_eq!(path_of(&map, "wiki/entities/firecrawl"), Some(canonical(&entity)));
    }

    #[test]
    fn matches_basenames_case_insensitively() {
        let (root, _) = vault("vellum_wikilink_case");
        let deep = write(root.path(), "wiki/concepts/deep.md", "d\n");
        let note = write(root.path(), "wiki/entities/Firecrawl.md", "f\n");

        let map = resolve(&deep, &["firecrawl"]);

        assert_eq!(path_of(&map, "firecrawl"), Some(canonical(&note)));
    }

    #[test]
    fn dangling_targets_resolve_to_none() {
        let (root, doc) = vault("vellum_wikilink_dangling");
        write(root.path(), "wiki/entities/firecrawl.md", "f\n");

        let map = resolve(&doc, &["wiki/entities/opencode", "电磁场与电磁波-第1章-矢量分析"]);

        assert_eq!(path_of(&map, "wiki/entities/opencode"), None);
        assert_eq!(path_of(&map, "电磁场与电磁波-第1章-矢量分析"), None);
        // key 集合与传入的目标逐字节相同（渲染层按原串查表）
        assert_eq!(map.len(), 2);
    }

    #[test]
    fn ambiguous_basename_picks_the_shortest_path_deterministically() {
        let (root, doc) = vault("vellum_wikilink_ambiguous");
        let shallow = write(root.path(), "dup.md", "浅\n");
        write(root.path(), "a/b/dup.md", "深\n");

        let map = resolve(&doc, &["dup"]);

        assert_eq!(path_of(&map, "dup"), Some(canonical(&shallow)));
    }

    #[test]
    fn rejects_parent_directory_targets() {
        let (root, _) = vault("vellum_wikilink_dotdot");
        let deep = write(root.path(), "wiki/deep.md", "d\n");
        let outside = write(root.path(), "secret.md", "s\n");

        // 前置条件：父目录里确实有 secret.md（只有 `..` 判定能拦下它）
        assert!(root.path().join("secret.md").is_file());
        assert!(deep.is_file());

        let map = resolve(&deep, &["../secret"]);

        assert_eq!(path_of(&map, "../secret"), None);
        assert_ne!(path_of(&map, "../secret"), Some(canonical(&outside)));
    }

    #[test]
    fn rejects_absolute_targets() {
        let (root, doc) = vault("vellum_wikilink_absolute");
        let note = write(root.path(), "absolute.md", "a\n");

        let map = resolve(&doc, &[canonical(&note).as_str(), "/etc/hosts", "C:\\Windows\\win.ini"]);

        for (target, resolved) in &map {
            assert_eq!(resolved, &None, "{target} 不该被解析出路径");
        }
    }

    #[test]
    fn rejects_empty_and_control_character_targets() {
        let (_root, doc) = vault("vellum_wikilink_invalid");

        let map = resolve(&doc, &["", "   ", "bad\0name"]);

        assert_eq!(path_of(&map, ""), None);
        assert_eq!(path_of(&map, "   "), None);
        assert_eq!(path_of(&map, "bad\0name"), None);
    }

    #[test]
    fn missing_document_directory_is_graceful() {
        let missing = std::env::temp_dir()
            .join("vellum_wikilink_no_such_dir")
            .join("note.md");

        let map = resolve(&missing, &["definitely-absent-target-xyz"]);

        assert_eq!(path_of(&map, "definitely-absent-target-xyz"), None);
    }

    #[test]
    fn skips_basename_fallback_without_a_vault_marker() {
        let outside = TestDir::new("vellum_wikilink_no_vault");
        let doc = write(outside.path(), "notes/index.md", "# 索引\n");
        let entity = write(outside.path(), "elsewhere/firecrawl.md", "f\n");
        assert!(entity.is_file());

        // 没有 .obsidian 标记（且 temp 祖先里也没有）：不做全库 basename 兜底，
        // 免得「任何同名的文件」都被认成链接目标
        let map = resolve(&doc, &["firecrawl"]);

        assert_eq!(path_of(&map, "firecrawl"), None);
    }
}

mod note_preview_tests {
    use super::*;
    use crate::document::read_note_preview_file;
    use std::collections::HashSet;

    /// 把 canonical 路径放进白名单返回（read_note_preview_file 以 canonical 形态查集合）。
    fn allow(path: &std::path::Path) -> HashSet<PathBuf> {
        let mut set = HashSet::new();
        set.insert(dunce::canonicalize(path).unwrap());
        set
    }

    #[test]
    fn preview_rejects_path_outside_allowlist() {
        let root = TestDir::new("vellum_preview_deny_test");
        let file = root.path().join("secret.md");
        fs::write(&file, "# 不该被读").unwrap();

        let allow = HashSet::new();
        let error = read_note_preview_file(&file, &allow).unwrap_err();
        assert!(error.contains("allowlist"));
    }

    #[test]
    fn preview_rejects_non_markdown_extension() {
        let root = TestDir::new("vellum_preview_ext_test");
        let file = root.path().join("data.txt");
        fs::write(&file, "plain text").unwrap();

        let allow = allow(&file);
        let error = read_note_preview_file(&file, &allow).unwrap_err();
        assert!(error.contains("markdown"));
    }

    #[test]
    fn preview_reads_markdown_head() {
        let root = TestDir::new("vellum_preview_ok_test");
        let file = root.path().join("note.md");
        fs::write(&file, "# 标题\n\n正文一段。").unwrap();

        let allow = allow(&file);
        let preview = read_note_preview_file(&file, &allow).unwrap();

        assert_eq!(preview.file_name, "note.md");
        assert_eq!(preview.markdown, "# 标题\n\n正文一段。");
        assert!(!preview.truncated);
    }

    #[test]
    fn preview_truncates_at_utf8_boundary() {
        let root = TestDir::new("vellum_preview_trunc_test");
        let file = root.path().join("long.md");
        // 65534 个 ASCII + 一个三字节 CJK 字「中」：文件 65537 字节，take(65536)
        // 正好切在「中」内部（字节 65534..65536），截断须回退到合法边界。
        let mut content = "a".repeat(65534);
        content.push('中');
        fs::write(&file, &content).unwrap();

        let allow = allow(&file);
        let preview = read_note_preview_file(&file, &allow).unwrap();

        assert!(preview.truncated);
        assert_eq!(preview.markdown.len(), 65534);
        assert!(preview.markdown.is_ascii());
    }
}

mod library_root_tests {
    use super::*;
    use crate::document::{
        build_basename_index, find_library_root, marker_at, resolve_wikilink_map,
        ANCESTOR_WALK_MAX_DEPTH,
    };
    use crate::state::LibraryMarker;

    /// canonical 形态的起点（生产路径上 from_dir 永远来自 canonical doc.parent()）。
    fn canonical(path: &std::path::Path) -> PathBuf {
        dunce::canonicalize(path).unwrap()
    }

    fn write(dir: &std::path::Path, relative: &str, body: &str) -> PathBuf {
        let path = dir.join(relative);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(&path, body).unwrap();
        path
    }

    /// 建一条 `d1/d2/.../dn/` 的目录链，返回最深一级。
    fn nest(root: &std::path::Path, levels: usize) -> PathBuf {
        let mut dir = root.to_path_buf();
        for i in 1..=levels {
            dir = dir.join(format!("d{i}"));
        }
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn finds_vellum_marker_at_document_directory() {
        // 文档所在目录 = 第 1 级：目录本身就是库根（同级 `.vellum` 赢 `.obsidian`）
        let root = TestDir::new("vellum_root_level1");
        fs::create_dir_all(root.path().join(".vellum")).unwrap();

        let found = find_library_root(&canonical(root.path())).unwrap();
        assert_eq!(found.0, canonical(root.path()));
        assert_eq!(found.1, LibraryMarker::Vellum);
    }

    #[test]
    fn vellum_wins_over_obsidian_at_same_level() {
        let root = TestDir::new("vellum_root_same_level");
        fs::create_dir_all(root.path().join(".vellum")).unwrap();
        fs::create_dir_all(root.path().join(".obsidian")).unwrap();
        let sub = canonical(&nest(root.path(), 1));

        let found = find_library_root(&sub).unwrap();
        assert_eq!(found.1, LibraryMarker::Vellum);
    }

    #[test]
    fn nearest_ancestor_wins_in_nested_vaults() {
        // 嵌套库：内层 `.obsidian` 比外层 `.vellum` 更近 → 内层赢
        let root = TestDir::new("vellum_root_nested");
        fs::create_dir_all(root.path().join(".vellum")).unwrap();
        let inner = nest(root.path(), 1);
        fs::create_dir_all(inner.join(".obsidian")).unwrap();
        let deep = canonical(&nest(&inner, 2));

        let found = find_library_root(&deep).unwrap();
        assert_eq!(found.0, canonical(&inner));
        assert_eq!(found.1, LibraryMarker::Obsidian);
    }

    #[test]
    fn marker_at_returns_vellum_over_obsidian() {
        let root = TestDir::new("vellum_marker_at");
        assert_eq!(marker_at(root.path()), None);
        fs::create_dir_all(root.path().join(".obsidian")).unwrap();
        assert_eq!(marker_at(root.path()), Some(LibraryMarker::Obsidian));
        fs::create_dir_all(root.path().join(".vellum")).unwrap();
        assert_eq!(marker_at(root.path()), Some(LibraryMarker::Vellum));
    }

    #[test]
    fn stops_at_depth_cap() {
        // 标记在第 9 级（从文档目录起）：恰好超帽 → 判定为「不是库」
        let root = TestDir::new("vellum_root_depth_cap");
        // d1..d8 是文档上方的 8 级；标记放在 root（第 9 级）
        fs::create_dir_all(root.path().join(".obsidian")).unwrap();
        let deep = canonical(&nest(root.path(), ANCESTOR_WALK_MAX_DEPTH));

        // 文档在 d8：d8(1) d7(2) … root(9) —— 标记在第 9 级，超过 8 级帽
        assert_eq!(find_library_root(&deep), None);
    }

    #[test]
    fn eight_level_semantics_document_dir_is_level_1() {
        // §8-5 拍板语义：文档所在目录 = 第 1 级，最多查到第 8 级（含端点）。
        // 从文档目录起建 7 级祖先链，标记放在最深一级（=第 8 级）：必须命中；
        // 若语义错算成「父目录 = 第 0 级」，这条就会在帽外漏掉。
        let root = TestDir::new("vellum_root_level8_edge");
        let mark = nest(root.path(), ANCESTOR_WALK_MAX_DEPTH - 1);
        fs::create_dir_all(mark.join(".obsidian")).unwrap();
        let doc_dir = canonical(&nest(&mark, 1));

        let found = find_library_root(&doc_dir).unwrap();
        assert_eq!(found.0, canonical(&mark));
    }

    #[test]
    fn stops_at_filesystem_root() {
        // 盘符根 / 文件系统根：parent() 为 None 时终止，不得越过
        let root = TestDir::new("vellum_root_fsroot");
        let mut dir = canonical(root.path());
        while dir.parent().is_some() {
            dir = dir.parent().unwrap().to_path_buf();
        }
        // 从根起（第 1 级 = 根本身）：无标记时返回 None，不 panic、不越过
        let _ = find_library_root(&dir);
    }

    #[test]
    fn wikilink_ancestor_search_respects_same_depth_cap() {
        // resolve_by_ancestors 必须与模式判定共用同一边界：目标在第 9 级不可解析
        let root = TestDir::new("vellum_wikilink_depth_cap");
        let target = write(root.path(), "target.md", "t\n");
        let deep_dir = canonical(&nest(root.path(), ANCESTOR_WALK_MAX_DEPTH));
        let doc = write(&deep_dir, "note.md", "# n\n");

        // 目标在 root = 第 9 级（deep 的 8 级祖先之上）：超出共享帽，必须 None
        let map = resolve_wikilink_map(&canonical(&doc), &["target".to_string()], None);
        assert_eq!(map.get("target").cloned().flatten(), None);
        // 目标文件确实存在——只是太深（判据是深度帽不是「不在」）
        assert!(target.is_file());

        // 帽外目录：再往文档目录下叠 1 级（目标仍在同一相对深度），同样必须 None
        let deeper = canonical(&nest(&deep_dir, 1));
        let deep_doc = write(&deeper, "note2.md", "# n\n");
        let map2 = resolve_wikilink_map(&canonical(&deep_doc), &["target".to_string()], None);
        assert_eq!(map2.get("target").cloned().flatten(), None);
    }

    #[test]
    fn wikilink_basename_fallback_uses_library_root_within_cap() {
        // 库根（第 2 级）在帽内：basename 兜底照常工作
        let root = TestDir::new("vellum_wikilink_within_cap");
        fs::create_dir_all(root.path().join(".obsidian")).unwrap();
        let sub = canonical(&nest(root.path(), 1));
        let doc = write(&sub, "note.md", "# n\n");
        let target = write(root.path(), "elsewhere/unique.md", "u\n");

        let index = build_basename_index(root.path());
        let map = resolve_wikilink_map(&canonical(&doc), &["unique".to_string()], Some(&index));
        assert_eq!(
            map.get("unique").cloned().flatten(),
            Some(canonical(&target).to_string_lossy().to_string())
        );
    }
}

mod wikilink_extract_tests {
    use crate::document::extract_wikilink_targets;

    fn targets(markdown: &str) -> Vec<String> {
        extract_wikilink_targets(markdown)
    }

    #[test]
    fn extracts_targets_dedup_preserving_first_occurrence() {
        assert_eq!(
            targets("见 [[a]] 与 [[b]]，再来一次 [[a]]。"),
            vec!["a", "b"]
        );
    }

    #[test]
    fn strips_markdown_extension_case_insensitively() {
        assert_eq!(
            targets("[[Note.MD]] [[Doc.MARKDOWN]] [[keep.txt]] [[plain]]"),
            vec!["Note", "Doc", "keep.txt", "plain"]
        );
    }

    #[test]
    fn splits_alias_then_fragment_with_cjk_and_spaces() {
        assert_eq!(
            targets("[[中文笔记|别名]] [[目标#章节]] [[dir/带 空格#片段|别名]]"),
            vec!["中文笔记", "目标", "dir/带 空格"]
        );
    }

    #[test]
    fn fragment_only_and_blank_inner_yield_no_target() {
        assert!(targets("[[#标题]] [[ ]]").is_empty());
    }

    #[test]
    fn fenced_code_is_masked_including_unterminated() {
        assert_eq!(
            targets("[[outer]]\n```\n[[fenced]]\n```\n~~~\n[[tilde]]\n~~~\n[[after]]"),
            vec!["outer", "after"]
        );
        assert_eq!(
            targets("[[outer]]\n```rust\n[[fenced]]\n[[also-fenced]]"),
            vec!["outer"]
        );
        assert_eq!(
            targets("```\n~~~\n[[still-fenced]]\n```\n[[after]]"),
            vec!["after"]
        );
        assert_eq!(targets("   ```\n[[x]]\n   ```"), Vec::<String>::new());
        assert_eq!(targets("    ```\n[[x]]\n    ```"), vec!["x"]);
    }

    #[test]
    fn inline_code_is_masked_but_unterminated_run_stays_verbatim() {
        assert_eq!(targets("a `[[x]]` b [[y]]"), vec!["y"]);
        assert_eq!(targets("a `[[x]]"), vec!["x"]);
        assert_eq!(targets("`` ` [[x]] `` 与 [[y]]"), vec!["y"]);
    }

    #[test]
    fn malformed_brackets_match_js_regex_semantics() {
        assert!(targets("[[a]b]]").is_empty());
        assert_eq!(targets("[[[a]]"), vec!["a"]);
        assert_eq!(targets("[[x [[y]] z]]"), vec!["y"]);
        assert_eq!(targets("text [[ok]] tail ]]"), vec!["ok"]);
    }

    #[test]
    fn js_whitespace_set_is_matched_exactly() {
        assert_eq!(targets("[[\u{FEFF}中文.MD\u{FEFF}]]"), vec!["中文"]);
        assert_eq!(
            targets("[[\u{0085}a\u{0085}]]"),
            vec!["\u{0085}a\u{0085}"]
        );
        assert_eq!(targets("\u{0085}```\n[[x]]"), vec!["x"]);
        assert_eq!(
            targets("\u{FEFF}```\n[[x]]\n```"),
            Vec::<String>::new()
        );
    }

    #[test]
    fn handles_crlf_and_cjk_utf8() {
        assert_eq!(
            targets("[[a]]\r\n```rust\r\n[[code]]\r\n```\r\n[[中文]]\r\n"),
            vec!["a", "中文"]
        );
    }
}
