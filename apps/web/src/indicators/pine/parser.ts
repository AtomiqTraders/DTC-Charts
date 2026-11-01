// Lexer + parser for the Pine Script (v5/v6) indicator language.
// Produces a small AST that interp.ts evaluates bar by bar.

export class PineError extends Error {
  constructor(
    message: string,
    public line: number,
    public col = 1,
  ) {
    super(message);
  }
}

// ---------------- lexer ----------------

type TokType = "num" | "str" | "id" | "op" | "kw" | "color" | "nl" | "indent" | "dedent" | "eof";
interface Tok {
  t: TokType;
  v: string;
  line: number;
  col: number;
}

const KEYWORDS = new Set(["if", "else", "for", "to", "by", "while", "var", "varip", "and", "or", "not", "true", "false", "break", "continue", "switch", "in"]);
const OPS = [":=", "+=", "-=", "*=", "/=", "%=", "==", "!=", "<=", ">=", "=>", "+", "-", "*", "/", "%", "<", ">", "=", "?", ":", "(", ")", "[", "]", ",", "."];
/** A line ending in one of these continues onto the next line. */
const CONTINUES = new Set(["+", "-", "*", "/", "%", "<", ">", "<=", ">=", "==", "!=", "?", ":", ",", "and", "or", "not", "=", ":=", "(", "["]);

function tokenizeLine(text: string, line: number, startCol: number, out: Tok[], depth: { n: number }) {
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const col = startCol + i;
    if (ch === " " || ch === "\t" || ch === "\r") {
      i++;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") break;
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(text[i + 1] ?? ""))) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(text.slice(i))!;
      out.push({ t: "num", v: m[0], line, col });
      i += m[0].length;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      let s = "";
      while (j < text.length && text[j] !== ch) {
        if (text[j] === "\\" && j + 1 < text.length) {
          const e = text[j + 1];
          s += e === "n" ? "\n" : e === "t" ? "\t" : e;
          j += 2;
        } else s += text[j++];
      }
      if (j >= text.length) throw new PineError("Unterminated string", line, col);
      out.push({ t: "str", v: s, line, col });
      i = j + 1;
      continue;
    }
    if (ch === "#") {
      const m = /^#([0-9a-fA-F]{8}|[0-9a-fA-F]{6})\b/.exec(text.slice(i));
      if (!m) throw new PineError("Invalid colour literal (use #RRGGBB or #RRGGBBAA)", line, col);
      out.push({ t: "color", v: m[0].toLowerCase(), line, col });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i))!;
      out.push({ t: KEYWORDS.has(m[0]) ? "kw" : "id", v: m[0], line, col });
      i += m[0].length;
      continue;
    }
    const op = OPS.find((o) => text.startsWith(o, i));
    if (!op) throw new PineError(`Unexpected character '${ch}'`, line, col);
    if (op === "(" || op === "[") depth.n++;
    if (op === ")" || op === "]") depth.n = Math.max(0, depth.n - 1);
    out.push({ t: "op", v: op, line, col });
    i += op.length;
  }
}

export function tokenize(src: string): Tok[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  // Group physical lines into logical lines (continuations joined).
  const logical: { indent: number; toks: Tok[]; line: number }[] = [];
  const depth = { n: 0 };
  for (let ln = 0; ln < lines.length; ln++) {
    const raw = lines[ln].replace(/\t/g, "    ");
    const body = raw.trimStart();
    if (!body || body.startsWith("//")) continue;
    const indent = raw.length - body.length;
    const prev = logical[logical.length - 1];
    const toks: Tok[] = [];
    const wasOpen = depth.n > 0;
    tokenizeLine(body, ln + 1, indent + 1, toks, depth);
    if (!toks.length) continue;
    const last = prev?.toks[prev.toks.length - 1];
    const prevIndent = prev?.indent ?? 0;
    // Pine continues a statement onto lines indented by a non-multiple of 4,
    // inside open brackets, or after a trailing operator.
    const continuation = prev && (wasOpen || (indent > prevIndent && (indent % 4 !== 0 || (!!last && CONTINUES.has(last.v)))));
    if (continuation && !(last && last.v === "=>")) prev.toks.push(...toks);
    else logical.push({ indent, toks, line: ln + 1 });
  }

  const out: Tok[] = [];
  const stack = [0];
  for (const l of logical) {
    const top = stack[stack.length - 1];
    if (l.indent > top) {
      stack.push(l.indent);
      out.push({ t: "indent", v: "", line: l.line, col: 1 });
    } else {
      while (l.indent < stack[stack.length - 1]) {
        stack.pop();
        out.push({ t: "dedent", v: "", line: l.line, col: 1 });
      }
      if (l.indent !== stack[stack.length - 1]) throw new PineError("Inconsistent indentation", l.line);
    }
    out.push(...l.toks);
    out.push({ t: "nl", v: "", line: l.line, col: 1 });
  }
  const end = lines.length;
  while (stack.length > 1) {
    stack.pop();
    out.push({ t: "dedent", v: "", line: end, col: 1 });
  }
  out.push({ t: "eof", v: "", line: end, col: 1 });
  return out;
}

// ---------------- AST ----------------

export type Expr =
  | { k: "num"; v: number; line: number }
  | { k: "str"; v: string; line: number }
  | { k: "bool"; v: boolean; line: number }
  | { k: "na"; line: number }
  | { k: "color"; v: string; line: number }
  | { k: "id"; name: string; line: number; id: number }
  | { k: "call"; callee: string; args: Expr[]; named: Record<string, Expr>; line: number; id: number; typeArgs?: string[] }
  | { k: "index"; obj: Expr; offset: Expr; line: number; id: number }
  | { k: "mcall"; obj: Expr; name: string; args: Expr[]; named: Record<string, Expr>; line: number; id: number }
  | { k: "field"; obj: Expr; name: string; line: number; id: number }
  | { k: "unary"; op: string; e: Expr; line: number }
  | { k: "binary"; op: string; l: Expr; r: Expr; line: number }
  | { k: "ternary"; c: Expr; a: Expr; b: Expr; line: number }
  | { k: "tuple"; items: Expr[]; line: number }
  | { k: "ifx"; node: Extract<Stmt, { k: "if" }>; line: number }
  | { k: "switch"; subject?: Expr; cases: { match?: Expr; body: Stmt[] }[]; line: number };

export interface Param {
  name: string;
  def?: Expr;
  /** Declared type, e.g. "float", "array<float>", "Point", "lib.Point". */
  type?: string;
}

export type Stmt =
  | { k: "decl"; name: string; isVar: boolean; type?: string; e: Expr; line: number }
  | { k: "tdecl"; names: string[]; e: Expr; line: number }
  | { k: "assign"; name: string; op: string; e: Expr; line: number }
  | { k: "fassign"; obj: Expr; field: string; op: string; e: Expr; line: number }
  | { k: "if"; cond: Expr; then: Stmt[]; else?: Stmt[]; line: number }
  | { k: "for"; v: string; from: Expr; to: Expr; by?: Expr; body: Stmt[]; line: number }
  | { k: "forin"; index?: string; v: string; arr: Expr; body: Stmt[]; line: number }
  | { k: "while"; cond: Expr; body: Stmt[]; line: number }
  | { k: "once"; cond?: Expr; body: Stmt[]; line: number }
  | { k: "break"; line: number }
  | { k: "continue"; line: number }
  | { k: "fn"; name: string; params: Param[]; body: Stmt[]; method?: boolean; exported?: boolean; line: number }
  | { k: "type"; name: string; fields: { name: string; type: string; def?: Expr }[]; exported?: boolean; line: number }
  | { k: "enum"; name: string; members: { name: string; title?: string }[]; exported?: boolean; line: number }
  | { k: "import"; path: string; alias: string; line: number }
  | { k: "expr"; e: Expr; line: number };

/** Type qualifiers that may precede a type name. */
const QUALIFIERS = new Set(["series", "simple", "const"]);
const ASSIGN_OPS = new Set([":=", "+=", "-=", "*=", "/=", "%="]);

/** The base of a type name: "array<float>" → "array", "float[]" → "array", "lib.Point" → "lib.Point". */
export function baseType(t: string) {
  if (t.endsWith("[]")) return "array";
  const i = t.indexOf("<");
  return i < 0 ? t : t.slice(0, i);
}

// ---------------- parser ----------------

export function parse(src: string): Stmt[] {
  const toks = tokenize(src);
  let p = 0;
  let nodeId = 0;
  const peek = (o = 0) => toks[p + o] ?? toks[toks.length - 1];
  const at = (t: TokType, v?: string, o = 0) => peek(o).t === t && (v === undefined || peek(o).v === v);
  const fail = (msg: string, tok = peek()): never => {
    throw new PineError(msg, tok.line, tok.col);
  };
  const expect = (t: TokType, v?: string) => {
    if (!at(t, v)) fail(`Expected ${v ?? t} but found '${peek().v || peek().t}'`);
    return toks[p++];
  };
  const eat = (t: TokType, v?: string) => (at(t, v) ? toks[p++] : null);
  const isName = (o = 0) => peek(o).t === "id";

  function program(): Stmt[] {
    const out: Stmt[] = [];
    while (!at("eof")) {
      if (eat("nl")) continue;
      out.push(statement());
    }
    return out;
  }

  function block(): Stmt[] {
    expect("nl");
    expect("indent");
    const out: Stmt[] = [];
    while (!at("dedent") && !at("eof")) {
      if (eat("nl")) continue;
      out.push(statement());
    }
    eat("dedent");
    return out;
  }

  // ----- types -----

  /**
   * Scans a type starting at token index j without consuming anything:
   * `float`, `chart.point`, `lib.Point`, `array<float>`, `map<string, Point>`, `float[]`.
   * Returns the type text and the index just past it, or null.
   */
  function scanType(j: number): { text: string; end: number } | null {
    const tk = (i: number) => toks[i];
    if (tk(j)?.t !== "id") return null;
    let text = tk(j).v;
    j++;
    while (tk(j)?.v === "." && tk(j + 1)?.t === "id") {
      text += "." + tk(j + 1).v;
      j += 2;
    }
    if (tk(j)?.v === "<") {
      const args: string[] = [];
      j++;
      for (;;) {
        const inner = scanType(j);
        if (!inner) return null;
        args.push(inner.text);
        j = inner.end;
        if (tk(j)?.v === ",") {
          j++;
          continue;
        }
        if (tk(j)?.v !== ">") return null;
        j++;
        break;
      }
      text += `<${args.join(", ")}>`;
    }
    if (tk(j)?.v === "[" && tk(j + 1)?.v === "]") {
      text += "[]";
      j += 2;
    }
    return { text, end: j };
  }

  /**
   * Consumes `[qualifier] Type` when it is followed by a name and then one of
   * `follow` (e.g. "=" for declarations). Returns the type, or undefined.
   */
  function typePrefix(follow: string[]): string | undefined {
    let j = p;
    while (toks[j]?.t === "id" && QUALIFIERS.has(toks[j].v) && toks[j + 1]?.t === "id") j++;
    const t = scanType(j);
    if (t && toks[t.end]?.t === "id") {
      const after = toks[t.end + 1];
      if (after && (follow.includes(after.v) || follow.includes(after.t))) {
        p = t.end;
        return t.text;
      }
    }
    // Only qualifiers (`series x = …` is not valid, but `simple len = 14` style params are tolerated).
    if (j > p && toks[j]?.t === "id" && follow.includes(toks[j + 1]?.v ?? "")) {
      p = j;
      return undefined;
    }
    return undefined;
  }

  // ----- statements -----

  /** Looks ahead for `name(params) =>`. */
  function isFnDef(o = 0) {
    if (!isName(o) || !at("op", "(", o + 1)) return false;
    let d = 0;
    for (let i = p + o + 1; i < toks.length; i++) {
      const t = toks[i];
      if (t.t === "nl" || t.t === "eof") return false;
      if (t.v === "(") d++;
      else if (t.v === ")" && --d === 0) return toks[i + 1]?.v === "=>";
    }
    return false;
  }

  function endOfStatement() {
    // A statement ending in a block (if/switch expression) already consumed its newline.
    if (peek(-1)?.t === "dedent") return;
    if (!at("eof") && !at("dedent")) expect("nl");
  }

  function fnDef(line: number, method: boolean, exported: boolean): Stmt {
    const name = expect("id").v;
    expect("op", "(");
    const params: Param[] = [];
    while (!at("op", ")")) {
      const type = typePrefix(["=", ",", ")"]);
      const pname = expect("id").v;
      params.push({ name: pname, type, def: eat("op", "=") ? expr() : undefined });
      if (!eat("op", ",")) break;
    }
    expect("op", ")");
    expect("op", "=>");
    if (method && !params.length) fail("A method needs at least one parameter (the object it works on)");
    if (at("nl")) return { k: "fn", name, params, body: block(), method, exported, line };
    const e = at("kw", "if") ? ifExpr() : expr();
    endOfStatement();
    return { k: "fn", name, params, body: [{ k: "expr", e, line }], method, exported, line };
  }

  function typeDecl(line: number, exported: boolean): Stmt {
    const name = expect("id").v;
    const fields: { name: string; type: string; def?: Expr }[] = [];
    if (at("nl") && at("indent", undefined, 1)) {
      expect("nl");
      expect("indent");
      while (!at("dedent") && !at("eof")) {
        if (eat("nl")) continue;
        eat("kw", "varip");
        eat("kw", "var");
        const t = scanType(p);
        if (!t || toks[t.end]?.t !== "id") fail("Expected a field: `type name` or `type name = default`");
        p = t!.end;
        const fname = expect("id").v;
        const def = eat("op", "=") ? expr() : undefined;
        fields.push({ name: fname, type: t!.text, def });
        if (!at("dedent") && !at("eof")) expect("nl");
      }
      eat("dedent");
    } else endOfStatement();
    return { k: "type", name, fields, exported, line };
  }

  function enumDecl(line: number, exported: boolean): Stmt {
    const name = expect("id").v;
    const members: { name: string; title?: string }[] = [];
    expect("nl");
    expect("indent");
    while (!at("dedent") && !at("eof")) {
      if (eat("nl")) continue;
      const m = expect("id").v;
      let title: string | undefined;
      if (eat("op", "=")) title = expect("str").v;
      members.push({ name: m, title });
      if (!at("dedent") && !at("eof")) expect("nl");
    }
    eat("dedent");
    if (!members.length) fail("An enum needs at least one field");
    return { k: "enum", name, members, exported, line };
  }

  function importDecl(line: number): Stmt {
    // import user/LibraryName/3 as alias
    let path = "";
    while (!at("nl") && !at("eof") && !(at("id", "as") && isName(1))) path += toks[p++].v;
    const parts = path.split("/");
    if (parts.length < 2) fail("Expected `import user/Library/version as alias`");
    const alias = eat("id", "as") ? expect("id").v : parts[1];
    endOfStatement();
    return { k: "import", path, alias, line };
  }

  function statement(): Stmt {
    const tok = peek();
    const line = tok.line;

    let exported = false;
    if (at("id", "export") && (isName(1) || at("kw", "var", 1))) {
      p++;
      exported = true;
    }
    if (at("id", "import") && isName(1) && !at("op", "=", 1) && !at("op", "(", 1)) {
      p++;
      return importDecl(line);
    }
    if (at("id", "type") && isName(1) && (at("nl", undefined, 2) || at("eof", undefined, 2))) {
      p++;
      return typeDecl(line, exported);
    }
    if (at("id", "enum") && isName(1) && at("nl", undefined, 2)) {
      p++;
      return enumDecl(line, exported);
    }
    if (at("id", "method") && isFnDef(1)) {
      p++;
      return fnDef(line, true, exported);
    }
    if (isFnDef()) return fnDef(line, false, exported);
    if (exported && !at("kw", "var") && !isName()) fail("export must be followed by a function, method, type, enum or constant");

    // once [condition] — runs its block the first time the condition holds on a closed bar.
    if (at("id", "once") && !at("op", "=", 1) && !at("op", ":=", 1) && !at("op", "(", 1) && !at("op", ".", 1) && !at("op", "[", 1) && !(at("op", undefined, 1) && ASSIGN_OPS.has(peek(1).v))) {
      p++;
      const cond = at("nl") ? undefined : expr();
      return { k: "once", cond, body: block(), line };
    }
    if (eat("kw", "if")) return ifStmt(line);
    if (eat("kw", "for")) {
      // for [i, v] in arr  /  for v in arr
      if (at("op", "[")) {
        p++;
        const index = expect("id").v;
        expect("op", ",");
        const v = expect("id").v;
        expect("op", "]");
        expect("kw", "in");
        const arr = expr();
        return { k: "forin", index, v, arr, body: block(), line };
      }
      if (isName() && at("kw", "in", 1)) {
        const v = toks[p].v;
        p += 2;
        const arr = expr();
        return { k: "forin", v, arr, body: block(), line };
      }
      const v = expect("id").v;
      expect("op", "=");
      const from = expr();
      expect("kw", "to");
      const to = expr();
      const by = eat("kw", "by") ? expr() : undefined;
      return { k: "for", v, from, to, by, body: block(), line };
    }
    if (eat("kw", "while")) {
      const cond = expr();
      return { k: "while", cond, body: block(), line };
    }
    if (eat("kw", "break")) return endOfStatement(), { k: "break", line };
    if (eat("kw", "continue")) return endOfStatement(), { k: "continue", line };

    // [a, b] = f()
    if (at("op", "[")) {
      const save = p;
      p++;
      const names: string[] = [];
      while (isName()) {
        names.push(toks[p++].v);
        if (!eat("op", ",")) break;
      }
      if (eat("op", "]") && eat("op", "=")) {
        const e = at("kw", "if") ? ifExpr() : expr();
        endOfStatement();
        return { k: "tdecl", names, e, line };
      }
      p = save;
    }

    let isVar = false;
    if (eat("kw", "var") || eat("kw", "varip")) isVar = true;
    // Optional types: `float x = …`, `var int n = 0`, `array<Point> pts = …`, `Point p = na`.
    const type = typePrefix(["="]);

    if (isName() && at("op", "=", 1)) {
      const name = toks[p].v;
      p += 2;
      const e = at("kw", "if") ? ifExpr() : expr();
      endOfStatement();
      return { k: "decl", name, isVar, type, e, line };
    }
    if (isVar || type) fail("Expected a variable declaration: `name = value`");

    // Reassignment: x := …, x += …, obj.field := …, arr.get(0).field += …
    if (looksLikeAssignment()) {
      const lhs = postfix();
      const op = toks[p++].v;
      const e = at("kw", "if") ? ifExpr() : expr();
      endOfStatement();
      if (lhs.k === "id" && !lhs.name.includes(".")) return { k: "assign", name: lhs.name, op, e, line };
      if (lhs.k === "id") {
        const dot = lhs.name.lastIndexOf(".");
        return { k: "fassign", obj: { k: "id", name: lhs.name.slice(0, dot), line, id: nodeId++ }, field: lhs.name.slice(dot + 1), op, e, line };
      }
      if (lhs.k === "field") return { k: "fassign", obj: lhs.obj, field: lhs.name, op, e, line };
      fail("Only variables and object fields can be assigned to");
    }
    const e = expr();
    if (at("op", "=")) fail("Use := to change an existing variable or object field");
    endOfStatement();
    return { k: "expr", e, line };
  }

  function ifStmt(line: number): Extract<Stmt, { k: "if" }> {
    const cond = expr();
    const then = block();
    let els: Stmt[] | undefined;
    if (eat("kw", "else")) {
      if (eat("kw", "if")) els = [ifStmt(peek(-1).line)];
      else els = block();
    }
    return { k: "if", cond, then, else: els, line };
  }

  /**
   * switch [subject]
   *     value => result      (or: condition => result without a subject)
   *     => default
   */
  function switchExpr(line: number): Expr {
    const subject = at("nl") ? undefined : expr();
    expect("nl");
    expect("indent");
    const cases: { match?: Expr; body: Stmt[] }[] = [];
    while (!at("dedent") && !at("eof")) {
      if (eat("nl")) continue;
      const caseLine = peek().line;
      const match = eat("op", "=>")
        ? undefined
        : (() => {
            const m = expr();
            expect("op", "=>");
            return m;
          })();
      let body: Stmt[];
      if (at("nl")) body = block();
      else {
        // A case can be a statement too: `=> x := 1`, `=> label.new(…)`.
        if (looksLikeAssignment()) body = [statementInline(caseLine)];
        else {
          const e = at("kw", "if") ? ifExpr() : expr();
          body = [{ k: "expr", e, line: caseLine }];
          if (!at("dedent") && !at("eof")) expect("nl");
        }
      }
      cases.push({ match, body });
    }
    eat("dedent");
    if (!cases.length) fail("switch needs at least one case");
    return { k: "switch", subject, cases, line };
  }

  /** Whether the tokens ahead are `target := …` (without consuming them). */
  function looksLikeAssignment() {
    const save = p;
    try {
      postfix();
      return at("op") && ASSIGN_OPS.has(peek().v);
    } catch {
      return false;
    } finally {
      p = save;
    }
  }

  /** A single-line reassignment used as a switch case body. */
  function statementInline(line: number): Stmt {
    const s = statement();
    s.line = line;
    return s;
  }

  function ifExpr(): Expr {
    const line = expect("kw", "if").line;
    return { k: "ifx", node: ifStmt(line), line };
  }

  // Precedence climbing.
  function expr(): Expr {
    return ternary();
  }

  function ternary(): Expr {
    const c = or();
    if (eat("op", "?")) {
      const a = ternary();
      expect("op", ":");
      const b = ternary();
      return { k: "ternary", c, a, b, line: c.line };
    }
    return c;
  }

  const binary = (next: () => Expr, ops: string[], kw = false) => (): Expr => {
    let l = next();
    while (ops.some((o) => at(kw ? "kw" : "op", o))) {
      const op = toks[p++].v;
      l = { k: "binary", op, l, r: next(), line: l.line };
    }
    return l;
  };

  const mul = binary(() => unary(), ["*", "/", "%"]);
  const add = binary(mul, ["+", "-"]);
  const cmp = binary(add, ["<", ">", "<=", ">="]);
  const eq = binary(cmp, ["==", "!="]);
  const and = binary(eq, ["and"], true);
  const or = binary(and, ["or"], true);

  function unary(): Expr {
    const tok = peek();
    if (eat("kw", "not")) return { k: "unary", op: "not", e: unary(), line: tok.line };
    if (at("op", "-") || at("op", "+")) {
      p++;
      return { k: "unary", op: tok.v, e: unary(), line: tok.line };
    }
    return postfix();
  }

  function callArgs() {
    const args: Expr[] = [];
    const named: Record<string, Expr> = {};
    while (!at("op", ")")) {
      if (isName() && at("op", "=", 1)) {
        const key = toks[p].v;
        p += 2;
        named[key] = expr();
      } else {
        if (Object.keys(named).length) fail("Positional arguments must come before named ones");
        args.push(expr());
      }
      if (!eat("op", ",")) break;
    }
    expect("op", ")");
    return { args, named };
  }

  function postfix(): Expr {
    let e = primary();
    for (;;) {
      if (at("op", "[")) {
        p++;
        const offset = expr();
        expect("op", "]");
        e = { k: "index", obj: e, offset, line: e.line, id: nodeId++ };
      } else if (at("op", ".") && isName(1) && at("op", "(", 2)) {
        // Method call on any expression: arr.shift().delete(), f(x).get(0)…
        const name = toks[p + 1].v;
        p += 3;
        const { args, named } = callArgs();
        e = { k: "mcall", obj: e, name, args, named, line: e.line, id: nodeId++ };
      } else if (at("op", ".") && isName(1)) {
        // Field of any expression: arr.get(0).price, f().x
        const name = toks[p + 1].v;
        p += 2;
        e = { k: "field", obj: e, name, line: e.line, id: nodeId++ };
      } else return e;
    }
  }

  /** `<float>`, `<string, Point>`, `<chart.point>` after a generic function name, if a call follows. */
  function typeArgs(): string[] | null {
    if (!at("op", "<")) return null;
    const args: string[] = [];
    let j = p + 1;
    for (;;) {
      const t = scanType(j);
      if (!t) return null;
      args.push(t.text);
      j = t.end;
      if (toks[j]?.v === ",") {
        j++;
        continue;
      }
      if (toks[j]?.v !== ">" || toks[j + 1]?.v !== "(") return null;
      p = j + 1;
      return args;
    }
  }

  function primary(): Expr {
    const tok = peek();
    const line = tok.line;
    if (eat("num")) return { k: "num", v: parseFloat(tok.v), line };
    if (eat("str")) return { k: "str", v: tok.v, line };
    if (eat("color")) return { k: "color", v: tok.v, line };
    if (eat("kw", "true")) return { k: "bool", v: true, line };
    if (eat("kw", "switch")) return switchExpr(line);
    if (at("kw", "if")) return ifExpr();
    if (eat("kw", "false")) return { k: "bool", v: false, line };
    if (eat("op", "(")) {
      const e = expr();
      expect("op", ")");
      return e;
    }
    if (eat("op", "[")) {
      const items: Expr[] = [];
      while (!at("op", "]")) {
        items.push(expr());
        if (!eat("op", ",")) break;
      }
      expect("op", "]");
      return { k: "tuple", items, line };
    }
    if (isName()) {
      let name = toks[p++].v;
      // Namespaced names: ta.sma, color.new, plot.style_line, myObj.field, lib.fn…
      while (at("op", ".") && isName(1)) {
        name += "." + toks[p + 1].v;
        p += 2;
      }
      // Generic calls: array.new<float>(…), map.new<string, float>(…), matrix.new<int>(…)
      const targs = typeArgs();
      if (targs) {
        // array.new<float> keeps its classic name array.new_float.
        if (/^array\.new$/.test(name) && targs.length === 1 && /^\w+$/.test(targs[0])) name += "_" + targs[0];
      }
      if (name === "na" && !at("op", "(")) return { k: "na", line };
      if (eat("op", "(")) {
        const { args, named } = callArgs();
        return { k: "call", callee: name, args, named, line, id: nodeId++, typeArgs: targs ?? undefined };
      }
      if (targs) fail("Expected ( after the type arguments");
      return { k: "id", name, line, id: nodeId++ };
    }
    return fail(`Unexpected '${tok.v || tok.t}'`);
  }

  return program();
}
