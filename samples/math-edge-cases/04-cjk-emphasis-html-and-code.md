# 04 · 中文强调、原始 HTML 共存与代码块隔离

> 用途：验证 `remark-cjk-friendly` 加粗/删除线包裹公式、含 `<` `>` 的公式触发 `rehypeRaw` 路径时与真实行内 HTML 共存，以及代码块/行内代码中的 `$$` 完全不受数学插件影响。

## 1. 中文标点紧贴强调与删除线包裹公式

预期效果：粗体与删除线均正常生效，不出现字面 `**` 或 `~~`。

**$\lambda_1$ 的特征向量**（括号紧贴粗体）。

**$f'(1)=0$、$f'(3)=1$**是两个导数条件。

**归纳证明 $0<x_{n+1}<x_n<1$**：设 $0<x_n<1$。

~~$x=0$~~（已修正为 $x^*=0$）。

## 2. 含 `<`、`>` 的公式与真实行内 HTML 共存

预期效果：不等号不会触发 HTML 吞字；旁边的 `<kbd>`、`<small>`、`<sup>` 正常渲染。

当 $0<x<1<\frac{\pi}{2}$ 时，有 $0<\sin x<x<\tan x$。

按 <kbd>Ctrl</kbd>+<kbd>F</kbd> 搜索，观察 <small>小号附注</small> 与上标 x<sup>2</sup> 是否正常，且紧随其后的 $a<b>c$（此处 $a<b$ 且 $b>c$）完整渲染。

## 3. KaTeX 内含中文与常用数学符号

预期效果：`\text{}` 中文、勾号 `✓`、黑板粗体 `\mathbb{R}^n` 均清晰显示，无控制台警告。

$$\text{供应量}\quad x_{11}+x_{12}\le u_1,\qquad x\in\mathbb{R}^n,\qquad \text{验算结果 } \checkmark.$$

## 4. 代码块与行内代码隔离

预期效果：下面代码围栏与反引号中的 `$$`、`$` 必须保持等宽源码，**绝不**被渲染成公式。

行内代码：`$$a = b$$`、`$5`、`$$\begin{cases} x=1 \end{cases}$$`。

```markdown
**模型**
$$\min z = c^T x$$
$$\text{s.t.}\quad\begin{cases}
Ax = b,\\
x \ge 0.
\end{cases}$$
```

```ts
const price = `$${amount}`;
const regex = /\$\$([\s\S]*?)\$\$/g;
```
