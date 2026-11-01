import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SUPPORTED } from "../../indicators/pine/interp";

interface Props {
  value: string;
  onChange(v: string): void;
  readOnly?: boolean;
  error?: { line: number; message: string } | null;
  onSave?(): void;
  onRun?(): void;
}

const KW = new Set([
  "if", "else", "for", "to", "by", "in", "while", "switch", "var", "varip", "and", "or", "not", "true", "false", "na", "break", "continue",
  "indicator", "strategy", "library", "study", "type", "enum", "method", "import", "export", "as", "once",
]);
const TYPES = new Set(["int", "float", "bool", "color", "string", "series", "simple", "const", "array", "map", "matrix", "line", "label", "box", "table", "linefill", "polyline", "chart.point"]);
const COMPLETIONS = [
  ...new Set([...SUPPORTED.functions, ...SUPPORTED.constants, ...SUPPORTED.variables, ...KW, "array", "map", "matrix", "polyline", "chart.point"]),
].sort();

const TOKEN = /(\/\/.*$)|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?)|(#[0-9a-fA-F]{6,8}\b)|(\b\d+\.?\d*(?:[eE][+-]?\d+)?\b)|([A-Za-z_][\w]*(?:\.[A-Za-z_]\w*)*)|(:=|=>|[-+*/%<>=!?:]=?|[()[\],])/g;

/** Highlights one line as React nodes (never innerHTML, so code can't inject markup). */
function highlight(line: string, key: number) {
  const out: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(line))) {
    if (m.index > last) out.push(line.slice(last, m.index));
    const [text, comment, str, color, num, ident, op] = m;
    let cls = "";
    if (comment) cls = text.startsWith("//@") ? "tk-anno" : "tk-comment";
    else if (str) cls = "tk-str";
    else if (color) cls = "tk-color";
    else if (num) cls = "tk-num";
    else if (ident) {
      const next = line.slice(m.index + text.length).trimStart()[0];
      if (KW.has(text)) cls = "tk-kw";
      else if (TYPES.has(text)) cls = "tk-type";
      else if (next === "(") cls = "tk-fn";
      else if (text.includes(".")) cls = "tk-ns";
      else if (["open", "high", "low", "close", "volume", "time", "bar_index", "hl2", "hlc3", "ohlc4"].includes(text)) cls = "tk-series";
    } else if (op) cls = "tk-op";
    out.push(
      color ? (
        <span key={out.length} className={cls}>
          <i className="tk-swatch" style={{ background: text }} />
          {text}
        </span>
      ) : cls ? (
        <span key={out.length} className={cls}>
          {text}
        </span>
      ) : (
        text
      ),
    );
    last = m.index + text.length;
    if (comment) break;
  }
  if (last < line.length) out.push(line.slice(last));
  return <div key={key}>{out.length ? out : "​"}</div>;
}

const LINE_H = 20;

export function CodeEditor({ value, onChange, readOnly, error, onSave, onRun }: Props) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const pre = useRef<HTMLDivElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const [charW, setCharW] = useState(7.8);
  const [suggest, setSuggest] = useState<{ items: string[]; sel: number; word: string; top: number; left: number } | null>(null);
  const pendingCaret = useRef<number | null>(null);

  const lines = useMemo(() => value.split("\n"), [value]);
  const rendered = useMemo(() => lines.map((l, i) => highlight(l, i)), [lines]);

  useEffect(() => {
    const c = document.createElement("canvas").getContext("2d")!;
    c.font = "13px 'JetBrains Mono', ui-monospace, monospace";
    setCharW(c.measureText("M").width);
  }, []);

  useLayoutEffect(() => {
    if (pendingCaret.current !== null && ta.current) {
      ta.current.selectionStart = ta.current.selectionEnd = pendingCaret.current;
      pendingCaret.current = null;
    }
  });

  const sync = () => {
    const t = ta.current!;
    if (pre.current) pre.current.style.transform = `translate(${-t.scrollLeft}px, ${-t.scrollTop}px)`;
    if (gutter.current) gutter.current.style.transform = `translateY(${-t.scrollTop}px)`;
  };

  const edit = (text: string, caret: number) => {
    pendingCaret.current = caret;
    onChange(text);
  };

  const updateSuggest = (text: string, caret: number) => {
    const before = text.slice(0, caret);
    const word = /[A-Za-z_][\w.]*$/.exec(before)?.[0] ?? "";
    if (word.length < 2) return setSuggest(null);
    const items = COMPLETIONS.filter((c) => c.startsWith(word) && c !== word).slice(0, 8);
    if (!items.length) return setSuggest(null);
    const lineNo = before.split("\n").length - 1;
    const col = before.length - before.lastIndexOf("\n") - 1;
    const t = ta.current!;
    setSuggest({ items, sel: 0, word, top: (lineNo + 1) * LINE_H + 10 - t.scrollTop, left: Math.max(0, (col - word.length) * charW + 14 - t.scrollLeft) });
  };

  const accept = (item: string) => {
    const t = ta.current!;
    const caret = t.selectionStart;
    const start = caret - (suggest?.word.length ?? 0);
    edit(value.slice(0, start) + item + value.slice(caret), start + item.length);
    setSuggest(null);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const t = e.currentTarget;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "s") {
      e.preventDefault();
      return onSave?.();
    }
    if (mod && e.key === "Enter") {
      e.preventDefault();
      return onRun?.();
    }
    e.stopPropagation(); // keep chart shortcuts out of the editor
    if (readOnly) return;
    if (suggest) {
      if (e.key === "ArrowDown") return (e.preventDefault(), setSuggest({ ...suggest, sel: (suggest.sel + 1) % suggest.items.length }));
      if (e.key === "ArrowUp") return (e.preventDefault(), setSuggest({ ...suggest, sel: (suggest.sel - 1 + suggest.items.length) % suggest.items.length }));
      if (e.key === "Tab" || e.key === "Enter") return (e.preventDefault(), accept(suggest.items[suggest.sel]));
      if (e.key === "Escape") return (e.preventDefault(), setSuggest(null));
    }
    const { selectionStart: s, selectionEnd: en } = t;
    if (e.key === "Tab") {
      e.preventDefault();
      const ls = value.lastIndexOf("\n", s - 1) + 1;
      if (s === en && !e.shiftKey) return edit(value.slice(0, s) + "    " + value.slice(en), s + 4);
      // Indent / outdent every selected line.
      const block = value.slice(ls, en);
      const changed = block
        .split("\n")
        .map((l) => (e.shiftKey ? l.replace(/^ {1,4}/, "") : "    " + l))
        .join("\n");
      return edit(value.slice(0, ls) + changed + value.slice(en), Math.max(ls, en + (changed.length - block.length)));
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const ls = value.lastIndexOf("\n", s - 1) + 1;
      const line = value.slice(ls, s);
      let indent = /^ */.exec(line)![0];
      if (/=>\s*$/.test(line) || /^\s*(if|else|for|while)\b/.test(line)) indent += "    ";
      const ins = "\n" + indent;
      return edit(value.slice(0, s) + ins + value.slice(en), s + ins.length);
    }
    if (mod && e.key === "/") {
      e.preventDefault();
      const ls = value.lastIndexOf("\n", s - 1) + 1;
      const block = value.slice(ls, en);
      const all = block.split("\n").every((l) => /^\s*\/\//.test(l) || !l.trim());
      const changed = block
        .split("\n")
        .map((l) => (all ? l.replace(/^(\s*)\/\/ ?/, "$1") : l.replace(/^(\s*)/, "$1// ")))
        .join("\n");
      return edit(value.slice(0, ls) + changed + value.slice(en), en + (changed.length - block.length));
    }
  };

  const errLine = error?.line ?? 0;

  return (
    <div className={`code ${readOnly ? "code--ro" : ""}`}>
      <div className="code__gutter">
        <div ref={gutter}>
          {lines.map((_, i) => (
            <div key={i} className={i + 1 === errLine ? "is-err" : ""}>
              {i + 1}
            </div>
          ))}
        </div>
      </div>
      <div className="code__body">
        <div className="code__pre" ref={pre} aria-hidden>
          {errLine > 0 && <div className="code__errline" style={{ top: (errLine - 1) * LINE_H }} />}
          {rendered}
        </div>
        <textarea
          ref={ta}
          className="code__ta"
          value={value}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          readOnly={readOnly}
          onChange={(e) => {
            onChange(e.target.value);
            updateSuggest(e.target.value, e.target.selectionStart);
          }}
          onKeyDown={onKeyDown}
          onScroll={sync}
          onBlur={() => setTimeout(() => setSuggest(null), 150)}
          onClick={() => setSuggest(null)}
          aria-label="Script source"
        />
        {suggest && (
          <div className="suggest glass-strong" style={{ top: suggest.top, left: suggest.left }}>
            {suggest.items.map((it, i) => (
              <button key={it} className={i === suggest.sel ? "on" : ""} onMouseDown={(e) => (e.preventDefault(), accept(it))}>
                {it}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
