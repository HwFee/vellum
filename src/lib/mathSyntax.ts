import type { Root } from "mdast";
import { mathFromMarkdown, mathToMarkdown } from "mdast-util-math";
import { math as upstreamMath, type Options as MathOptions } from "micromark-extension-math";
import type {
  Code,
  Construct,
  Effects,
  Extension,
  State,
  TokenizeContext,
} from "micromark-util-types";
import type { Plugin } from "unified";

const EOF = null;
const DOLLAR = 36;
const BACKSLASH = 92;
const TAB_SIZE = 4;

// Match micromark-util-character codes without runtime imports from transitive packages:
// -5 = CR, -4 = LF, -3 = CRLF, -2 = virtual HT, -1 = virtual space, 32 = space.
function isLineEnding(code: Code): boolean {
  return code !== EOF && code < -2;
}

function isSpace(code: Code): boolean {
  return code === -2 || code === -1 || code === 32;
}

function consumeSpace(
  effects: Effects,
  ok: State,
  type: "linePrefix" | "whitespace",
  max?: number
): State {
  const limit = max ? max - 1 : Infinity;
  let size = 0;

  return start;

  function start(code: Code): State | undefined {
    if (isSpace(code)) {
      effects.enter(type);
      return prefix(code);
    }
    return ok(code);
  }

  function prefix(code: Code): State | undefined {
    if (isSpace(code) && size++ < limit) {
      effects.consume(code);
      return prefix;
    }
    effects.exit(type);
    return ok(code);
  }
}

const nonLazyContinuation: Construct = {
  tokenize: tokenizeNonLazyContinuation,
  partial: true,
};

function tokenizeNonLazyContinuation(
  this: TokenizeContext,
  effects: Effects,
  ok: State,
  nok: State
): State {
  const self = this;

  return start;

  function start(code: Code): State | undefined {
    if (code === EOF) {
      return nok(code);
    }
    effects.enter("lineEnding");
    effects.consume(code);
    effects.exit("lineEnding");
    return lineStart;
  }

  function lineStart(code: Code): State | undefined {
    return self.parser.lazy[self.now().line] ? nok(code) : ok(code);
  }
}

/**
 * Display-math (`$$`) flow construct fixing upstream micromark-extension-math@3.1.0:
 * - Opening-line text after `$$` is emitted as `mathFlowValue` (never `mathFlowFenceMeta`,
 *   which mdast-util-math unescapes and rehype-katex drops).
 * - Closing `$$` is accepted both on its own line and at the end of a formula line
 *   (single-line `$$...$$` and multi-line `$$...\n...$$`).
 * - Single-line `$$...$$` with trailing non-whitespace (e.g. `$$a$$ 和 $$b$$`) aborts
 *   back to paragraph + inline math.
 */
const mathFlow: Construct = {
  tokenize: tokenizeMathFlow,
  concrete: true,
  name: "mathFlow",
};

function tokenizeMathFlow(
  this: TokenizeContext,
  effects: Effects,
  ok: State,
  nok: State
): State {
  const self = this;
  const tail = self.events[self.events.length - 1];
  const initialSize =
    tail && tail[1].type === "linePrefix"
      ? tail[2].sliceSerialize(tail[1], true).length
      : 0;
  let sizeOpen = 0;

  let inOpeningValue = false;
  let trailingBackslashes = 0;
  let sawUnescapedSingleDollar = false;
  let openingDollarAbort = false;
  let hasNonSpaceOnLine = false;

  return start;

  function start(code: Code): State | undefined {
    effects.enter("mathFlow");
    effects.enter("mathFlowFence");
    effects.enter("mathFlowFenceSequence");
    return sequenceOpen(code);
  }

  function sequenceOpen(code: Code): State | undefined {
    if (code === DOLLAR) {
      effects.consume(code);
      sizeOpen += 1;
      return sequenceOpen;
    }

    if (sizeOpen < 2) {
      return nok(code);
    }

    effects.exit("mathFlowFenceSequence");
    return consumeSpace(effects, openingAfterSpace, "whitespace")(code);
  }

  function openingAfterSpace(code: Code): State | undefined {
    // Exit mathFlowFence before any formula text so mdast-util-math starts buffering
    // raw mathFlowValue tokens without Markdown string unescaping.
    effects.exit("mathFlowFence");

    if (code === EOF || isLineEnding(code)) {
      if (self.interrupt) {
        return ok(code);
      }
      if (code === EOF) {
        return after(code);
      }
      return effects.attempt(
        nonLazyContinuation,
        beforeNonLazyContinuation,
        after
      )(code);
    }

    inOpeningValue = false;
    trailingBackslashes = 0;
    sawUnescapedSingleDollar = false;
    openingDollarAbort = false;
    return openingLine(code);
  }

  function openingLine(code: Code): State | undefined {
    if (code === EOF) {
      if (inOpeningValue) {
        effects.exit("mathFlowValue");
        inOpeningValue = false;
      }
      return nok(code);
    }

    if (isLineEnding(code)) {
      if (inOpeningValue) {
        effects.exit("mathFlowValue");
        inOpeningValue = false;
      }
      if (sawUnescapedSingleDollar) {
        return nok(code);
      }
      if (self.interrupt) {
        return ok(code);
      }
      return effects.attempt(
        nonLazyContinuation,
        beforeNonLazyContinuation,
        after
      )(code);
    }

    if (code === DOLLAR) {
      if (inOpeningValue) {
        effects.exit("mathFlowValue");
        inOpeningValue = false;
      }
      const escaped = trailingBackslashes % 2 === 1;
      trailingBackslashes = 0;
      openingDollarAbort = false;

      return effects.attempt(
        { tokenize: tokenizeOpeningClosingFence, partial: true },
        after,
        openingNonClosingDollar(escaped)
      )(code);
    }

    if (!inOpeningValue) {
      effects.enter("mathFlowValue");
      inOpeningValue = true;
    }

    if (code === BACKSLASH) {
      trailingBackslashes += 1;
    } else {
      trailingBackslashes = 0;
    }

    effects.consume(code);
    return openingLine;
  }

  function openingNonClosingDollar(escaped: boolean): State {
    return (code: Code): State | undefined => {
      if (openingDollarAbort) {
        return nok(code);
      }
      if (!escaped) {
        sawUnescapedSingleDollar = true;
      }
      effects.enter("mathFlowValue");
      inOpeningValue = true;
      return consumeOpeningDollars(code);
    };
  }

  function consumeOpeningDollars(code: Code): State | undefined {
    if (code === DOLLAR) {
      effects.consume(code);
      return consumeOpeningDollars;
    }
    return openingLine(code);
  }

  function tokenizeOpeningClosingFence(
    fenceEffects: Effects,
    fenceOk: State,
    fenceNok: State
  ): State {
    let size = 0;

    return fenceStart;

    function fenceStart(code: Code): State | undefined {
      fenceEffects.enter("mathFlowFence");
      fenceEffects.enter("mathFlowFenceSequence");
      return sequenceClose(code);
    }

    function sequenceClose(code: Code): State | undefined {
      if (code === DOLLAR) {
        size += 1;
        fenceEffects.consume(code);
        return sequenceClose;
      }

      if (size < sizeOpen) {
        return fenceNok(code);
      }

      if (size > sizeOpen) {
        openingDollarAbort = true;
        return fenceNok(code);
      }

      fenceEffects.exit("mathFlowFenceSequence");
      return consumeSpace(fenceEffects, afterOpeningClose, "whitespace")(code);
    }

    function afterOpeningClose(code: Code): State | undefined {
      if (code === EOF || isLineEnding(code)) {
        fenceEffects.exit("mathFlowFence");
        return fenceOk(code);
      }
      openingDollarAbort = true;
      return fenceNok(code);
    }
  }

  function beforeNonLazyContinuation(code: Code): State | undefined {
    return effects.attempt(
      { tokenize: tokenizeClosingFence, partial: true },
      after,
      contentStart
    )(code);
  }

  function contentStart(code: Code): State | undefined {
    return (
      initialSize
        ? consumeSpace(
            effects,
            beforeContentChunk,
            "linePrefix",
            initialSize + 1
          )
        : beforeContentChunk
    )(code);
  }

  function beforeContentChunk(code: Code): State | undefined {
    hasNonSpaceOnLine = false;

    if (code === EOF) {
      return after(code);
    }

    if (isLineEnding(code)) {
      return effects.attempt(
        nonLazyContinuation,
        beforeNonLazyContinuation,
        after
      )(code);
    }

    effects.enter("mathFlowValue");
    return contentChunk(code);
  }

  function contentChunk(code: Code): State | undefined {
    if (code === EOF || isLineEnding(code)) {
      effects.exit("mathFlowValue");
      return beforeContentChunk(code);
    }

    if (code === DOLLAR && hasNonSpaceOnLine) {
      effects.exit("mathFlowValue");
      return effects.attempt(
        { tokenize: tokenizeInlineClosingFence, partial: true },
        after,
        contentResumeDollar
      )(code);
    }

    if (!isSpace(code)) {
      hasNonSpaceOnLine = true;
    }

    effects.consume(code);
    return contentChunk;
  }

  function contentResumeDollar(code: Code): State | undefined {
    // Consume the whole consecutive `$` run so a failed `$$$` never retries at the 2nd `$`.
    effects.enter("mathFlowValue");
    return consumeContentDollars(code);
  }

  function consumeContentDollars(code: Code): State | undefined {
    if (code === DOLLAR) {
      effects.consume(code);
      return consumeContentDollars;
    }
    return contentChunk(code);
  }

  function after(code: Code): State | undefined {
    effects.exit("mathFlow");
    return ok(code);
  }

  function tokenizeClosingFence(
    fenceEffects: Effects,
    fenceOk: State,
    fenceNok: State
  ): State {
    let size = 0;
    const disableNull = self.parser.constructs.disable.null;

    return consumeSpace(
      fenceEffects,
      beforeSequenceClose,
      "linePrefix",
      disableNull?.includes("codeIndented") ? undefined : TAB_SIZE
    );

    function beforeSequenceClose(code: Code): State | undefined {
      if (code !== DOLLAR) {
        return fenceNok(code);
      }
      fenceEffects.enter("mathFlowFence");
      fenceEffects.enter("mathFlowFenceSequence");
      return sequenceClose(code);
    }

    function sequenceClose(code: Code): State | undefined {
      if (code === DOLLAR) {
        size += 1;
        fenceEffects.consume(code);
        return sequenceClose;
      }

      if (size < sizeOpen) {
        return fenceNok(code);
      }

      fenceEffects.exit("mathFlowFenceSequence");
      return consumeSpace(fenceEffects, afterSequenceClose, "whitespace")(code);
    }

    function afterSequenceClose(code: Code): State | undefined {
      if (code === EOF || isLineEnding(code)) {
        fenceEffects.exit("mathFlowFence");
        return fenceOk(code);
      }
      return fenceNok(code);
    }
  }

  function tokenizeInlineClosingFence(
    fenceEffects: Effects,
    fenceOk: State,
    fenceNok: State
  ): State {
    let size = 0;

    return fenceStart;

    function fenceStart(code: Code): State | undefined {
      fenceEffects.enter("mathFlowFence");
      fenceEffects.enter("mathFlowFenceSequence");
      return sequenceClose(code);
    }

    function sequenceClose(code: Code): State | undefined {
      if (code === DOLLAR) {
        size += 1;
        fenceEffects.consume(code);
        return sequenceClose;
      }

      if (size !== sizeOpen) {
        return fenceNok(code);
      }

      fenceEffects.exit("mathFlowFenceSequence");
      return consumeSpace(fenceEffects, afterInlineClose, "whitespace")(code);
    }

    function afterInlineClose(code: Code): State | undefined {
      if (code === EOF || isLineEnding(code)) {
        fenceEffects.exit("mathFlowFence");
        return fenceOk(code);
      }
      return fenceNok(code);
    }
  }
}

export function vellumMath(options?: MathOptions | null): Extension {
  const base = upstreamMath(options);
  return {
    ...base,
    flow: {
      ...base.flow,
      [DOLLAR]: mathFlow,
    },
  };
}

const emptyOptions: Readonly<MathOptions> = {};

export const remarkVellumMath: Plugin<[MathOptions?], Root> = function remarkVellumMath(
  options
) {
  const settings = options || emptyOptions;
  const data = this.data() as {
    micromarkExtensions?: Extension[];
    fromMarkdownExtensions?: unknown[];
    toMarkdownExtensions?: unknown[];
  };

  const micromarkExtensions =
    data.micromarkExtensions || (data.micromarkExtensions = []);
  const fromMarkdownExtensions =
    data.fromMarkdownExtensions || (data.fromMarkdownExtensions = []);
  const toMarkdownExtensions =
    data.toMarkdownExtensions || (data.toMarkdownExtensions = []);

  micromarkExtensions.push(vellumMath(settings));
  fromMarkdownExtensions.push(mathFromMarkdown());
  toMarkdownExtensions.push(mathToMarkdown(settings));
};
