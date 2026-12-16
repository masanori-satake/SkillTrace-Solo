// レポート（report.ts）と文書コピー（document.ts）で共有する小さな部品。

/** 表示言語。拡張はホスト（VS Code / Kiro）の表示言語から決めて各レンダラへ渡す。
 *  core は vscode に依存しないため、言語は引数で受け取る。既定は "ja" で、
 *  言語を指定しない呼び出し（テスト含む）は従来どおり日本語になる */
export type Lang = "ja" | "en";

/** ホストの表示言語（vscode.env.language）から Lang を決める。日本語以外は英語に寄せる
 *  （VS Code の nls フォールバックと同じ考え方） */
export function langFromEnv(language: string | undefined): Lang {
  return language && language.toLowerCase().startsWith("ja") ? "ja" : "en";
}
export function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

/**
 * ファイル名として安全な文字列にサニタイズする。
 * セッションID等、外部ファイルや記録由来の文字列をファイル名の一部（例: 一時ファイル）として
 * 結合する際、パストラバーサル（../ や区切り文字）や予期しない特殊文字によるファイル破損・
 * 任意ファイル上書きを防ぐための防御的サニタイズ。
 */
export function sanitizeFilenamePart(name: string | null | undefined): string {
  if (!name) return "session";
  // 英数字・ハイフン・アンダースコアのみを許可し、それ以外をアンダースコアに置換
  const sanitized = String(name).replace(/[^a-zA-Z0-9_-]/g, "_");
  // 連続するアンダースコアの圧縮と両端のトリム
  const trimmed = sanitized.replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  return trimmed.length > 0 ? trimmed : "session";
}
export const fmt = (n: number | null | undefined): string => (n === null || n === undefined ? "—" : n.toLocaleString("en-US"));

/** Kiro のクレジット実測の表示（小数2桁。Kiro の画面表示に合わせる） */
export const fmtCredits = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : v.toFixed(2));

/** ツール名の一覧を数える */
export function countTools(tools: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const t of tools) counts.set(t, (counts.get(t) ?? 0) + 1);
  return counts;
}

/**
 * ツールのグループ分け（クレジット実測のマトリクス表の列の並びと色づけ用）。
 * 似た役割のツールを近くに置き、グループごとに列見出しの色を揃える。
 * 分類はツール名に含まれるキーワードで行い、どれにも当てはまらなければ
 * 「その他」。キーワードの判定順が分類を決めるため、配列の順序が意味を持つ
 * （例: invoke_sub_agent は sub_agent を含むので、他の語より先に判定する）
 */
export interface ToolGroupDef { id: string; label: string; labelEn: string; color: string; keywords: string[] }
export const TOOL_GROUPS: ToolGroupDef[] = [
  { id: "read", label: "読み取り・探索", labelEn: "Read / explore", color: "#dbeafe", keywords: ["read", "list", "grep", "search", "glob"] },
  { id: "write", label: "書き込み・編集", labelEn: "Write / edit", color: "#dcfce7", keywords: ["write", "replace", "edit", "create", "patch", "insert", "delete", "append"] },
  { id: "exec", label: "実行", labelEn: "Execute", color: "#ede9fe", keywords: ["execute", "run", "command", "shell", "terminal", "pwsh", "bash"] },
  { id: "subagent", label: "サブエージェント", labelEn: "Sub-agents", color: "#ffedd5", keywords: ["sub_agent", "subagent"] },
  { id: "interact", label: "進行・対話", labelEn: "Progress / dialogue", color: "#fce7f3", keywords: ["progress", "user_input", "input", "ask"] },
  { id: "other", label: "その他", labelEn: "Other", color: "#e5e7eb", keywords: [] },
];
const TOOL_GROUP_ORDER = ["subagent", "read", "write", "exec", "interact", "other"];
const TOOL_GROUP_BY_ID = new Map(TOOL_GROUPS.map(g => [g.id, g]));
const TOOL_GROUP_CHECK_ORDER = TOOL_GROUP_ORDER.map(id => TOOL_GROUP_BY_ID.get(id)!).filter(g => g.keywords.length);

export function toolGroupOf(name: string): ToolGroupDef {
  const n = name.toLowerCase();
  for (const g of TOOL_GROUP_CHECK_ORDER) {
    if (g.keywords.some(k => n.includes(k))) return g;
  }
  return TOOL_GROUP_BY_ID.get("other")!;
}

export interface ToolColumn { name: string; group: ToolGroupDef; total: number }

/**
 * マトリクス表の列モデル: セッション全体で使われたツールを列にする。
 * 並びはグループ順（TOOL_GROUPS の定義順）→ グループ内は合計回数の多い順
 * → 同数は名前順。全ターンで同じ列順になるため、行同士を比べられる
 */
export function toolColumns(turns: { usedTools: string[] }[]): ToolColumn[] {
  const totals = new Map<string, number>();
  for (const t of turns) for (const [name, c] of countTools(t.usedTools)) totals.set(name, (totals.get(name) ?? 0) + c);
  const groupRank = new Map(TOOL_GROUPS.map((g, i) => [g.id, i]));
  return [...totals.entries()]
    .map(([name, total]) => ({ name, group: toolGroupOf(name), total }))
    .sort((a, b) =>
      (groupRank.get(a.group.id)! - groupRank.get(b.group.id)!) ||
      (b.total - a.total) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** グループの表示名（言語で出し分ける） */
export function toolGroupLabel(g: ToolGroupDef, lang: Lang = "ja"): string {
  return lang === "en" ? g.labelEn : g.label;
}

/** 列モデルに現れるグループだけを、列と同じ順で返す（凡例用） */
export function toolGroupsPresent(columns: ToolColumn[]): ToolGroupDef[] {
  const seen = new Set<string>();
  const out: ToolGroupDef[] = [];
  for (const c of columns) if (!seen.has(c.group.id)) { seen.add(c.group.id); out.push(c.group); }
  return out;
}

/** 入力トークンの3分解。Copilot の記録では「入力」はキャッシュ読取・書込を含む総数のため、
 *  新規入力は差し引いて求める（Issue #9: 消費の構造を見せる）。
 *  キャッシュ合計が入力合計を超える不整合な記録では、実測値を切り詰めて見せたりせず、
 *  null を返して「3分解できない」ことを表示側に伝える */
export function inputSplit(t: { inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }): { fresh: number; cacheRead: number; cacheWrite: number } | null {
  const input = Math.max(0, t.inputTokens);
  const cacheRead = Math.max(0, t.cacheReadTokens);
  const cacheWrite = Math.max(0, t.cacheWriteTokens);
  if (cacheRead + cacheWrite > input) return null;
  return { fresh: input - cacheRead - cacheWrite, cacheRead, cacheWrite };
}

/** キャッシュ書込が発生したターン（1始まり）と、初回ターン以外で最大の書込。
 *  診断ではなく観測として示すための事実だけを返す */
export function cacheWriteFacts(turns: { turn: number; cacheWriteTokens: number }[]): { turns: number[]; maxLater: { turn: number; tokens: number } | null } {
  const hits = turns.filter(t => t.cacheWriteTokens > 0).map(t => ({ turn: t.turn + 1, tokens: t.cacheWriteTokens }));
  const later = hits.filter(h => h.turn > 1);
  const maxLater = later.length ? later.reduce((a, b) => (b.tokens > a.tokens ? b : a)) : null;
  return { turns: hits.map(h => h.turn), maxLater };
}

/** キャッシュ書込の発生ターンを観測として述べる一文（発生がなければ空文字） */
export function cacheWriteObservation(turns: { turn: number; cacheWriteTokens: number }[], lang: Lang = "ja"): string {
  const f = cacheWriteFacts(turns);
  if (!f.turns.length) return "";
  if (lang === "en") {
    let s = `Turns with cache writes: ${f.turns.join(", ")}`;
    if (f.maxLater) s += `. The largest write after the first turn was in turn ${f.maxLater.turn} (${fmt(f.maxLater.tokens)} tokens)`;
    return s;
  }
  let s = `キャッシュ書込が発生したターン: ${f.turns.join("・")}`;
  if (f.maxLater) s += `。初回ターン以外で最大の書込はターン${f.maxLater.turn}（${fmt(f.maxLater.tokens)} トークン）です`;
  return s;
}

/** 記録で起動が確認できたが、現在のワークスペースで見つからなかったスキルへの注記文（無ければ空文字列） */
export function undiscoveredSkillsNote(names: string[] | undefined, lang: Lang = "ja", workspace?: string): string {
  if (!names?.length) return "";
  const base = lang === "en"
    ? `The record shows these skills were activated, but they were not found in the current workspace (they may have been moved, renamed or deleted): ${names.join(", ")}`
    : `記録では次のスキルが起動していますが、現在のワークスペースでは見つかりませんでした（移動・改名・削除された可能性があります）: ${names.join(", ")}`;
  // 見つからない理由が「別のワークスペースで実行した」ことにある場合に、
  // 利用者が次に何をすればいいか分かるよう、実行時の場所と開く操作を案内する
  if (!workspace) return base;
  return base + (lang === "en"
    ? ` This session ran in ${workspace}. Open that workspace to see the reference tree.`
    : `このセッションは ${workspace} で実行されました。そのワークスペースを開くと、参照ツリーを表示できます。`);
}

/** 記録に残るパスから所在を特定できたスキルへの注記文（無ければ空文字列）。
 *  ワークスペース外のスキルを通常の発見と区別できるよう、出自と場所を示す（Issue #60） */
export function recordLocatedSkillsNote(located: { name: string; dir: string }[] | undefined, lang: Lang = "ja"): string {
  if (!located?.length) return "";
  const list = located.map(s => `${s.name} (${s.dir})`).join(", ");
  return lang === "en"
    ? `The following skills were located from paths in the record (outside the session's workspace): ${list}`
    : `次のスキルは、記録に残るパスから所在を特定しました（セッションのワークスペース外）: ${list}`;
}

/** Kiro: 最初に記録された文脈使用率（contextUsage の最初のスナップショット。
 *  最初のターンの途中で記録されるため「開始前」の値ではない。常時コンテキストの量の目安として使う） */
export function firstContextUsageRatio(series?: { ratio: number }[] | null): number | null {
  return series && series.length ? series[0].ratio : null;
}

/** 用語の説明（用語集 v0.1）。レポート末尾の表と、文書コピーの用語表で共有する。
 *  用語が増えたら、ここだけをメンテする */
export const GLOSSARY: [string, string][] = [
  ["[到達の確度：ファイルのデータがLLMに入力された記録があるか] 到達の確度（高 / 中 / 低）", "そのファイルが実際に読み込まれた（到達した）ことを、記録からどれだけ確かに言えるかです。確度高: 内容がモデルのコンテキストに読み込まれた（loaded into context）ことを確認できた状態。確度中: ファイルを読むツール呼び出し（tool call）が成功した記録はあるが、内容がコンテキストに載ったところまでは記録から断定できない。確度低: 会話や記録の中でファイルへの言及はあるだけで、読み取りの記録はない（読まれたかどうかは判断できません）。"],
  ["[記録なし：そのファイルのデータがLLMに入力された記録が見つからなかったこと] 記録なし", "そのファイルについての記録が見つからなかった、という意味です。「読まれていない」という意味ではありません（記録の残り方には範囲があります）。"],
  ["[到達順序：ファイルのデータがLLMに入力された順番] 到達・到達順序", "ファイルがコンテキストに読み込まれた（または読み取られた）ことを「到達」と呼んでいます。到達順はその順番で、番号はセッション全体の通し番号です。"],
  ["[スキル起動：スキル本文が読み込まれ実行されること] スキル起動（activation）", "依頼がスキルの description にマッチし（またはスラッシュコマンドで呼ばれ）、SKILL.md 本文がコンテキストに読み込まれることです。スキルは progressive disclosure（段階的開示）で読み込まれます: まず name と description（metadata）だけが常にコンテキストにあり、起動時に本文（instructions）、参照されたときに同梱ファイル（bundled resources）が読み込まれます。"],
  ["コンテキスト", "モデルがそのターンで参照している情報全体（システムの指示、会話履歴、読み込まれたファイルなど）のことです。その上限がコンテキストウィンドウ（context window）で、上限に近づくと古い内容が要約・切り捨てられることがあります。"],
  ["[キャッシュ読取量：前回までのキャッシュが再利用できた量] [キャッシュ書込量：再利用のために保存されたデータ量] [新規入力量：再利用も保存もされず、新しく処理された入力の量] キャッシュ", "前のターンに送った入力と共通する部分を再利用する仕組みです。キャッシュ読取は再利用で済んだ入力、キャッシュ書込は将来の再利用のために保存された入力を指します。コンテキストの上限を増やすものではなく、同じ内容を繰り返し送るコストと時間を減らすためのものです。"],
  ["[コンテキストウィンドウ占有量／占有率：LLMへの入力が上限に占める量と割合] コンテキストウィンドウ占有量／占有率", "セッションの最後のターン時点で、コンテキストウィンドウの上限に対してどれだけ使っていたかです。使用量はトークン数、使用率はその割合を指します。"],
  ["[クレジット消費量：Kiroで、ターンごとの作業量に対して記録された利用量] クレジット（credit）", "Kiro での利用量の単位です。トークン数ではなく、依頼（ターン）ごとの作業量に対して課金・記録される単位で、セッション記録の usage_summary にターン単位で残ります。Kiro のセッションでは、SkillTrace はこのクレジット実測を表示します（トークンの内訳は記録されません）。"],
  ["[推定トークン量：ファイルのデータから算出した、LLMに入力される量の概算] 推定トークン量", "ファイルの文字数から概算したトークン数です。実際に消費される量とは別物で、大きさの目安として使います。"],
  ["[ターン別入力量：そのターンにLLMに入力された全体の量] [出力トークン量：LLMが返した文章の量] [推論トークン量：LLMが文章を返す前に内部で考えた量] 実測", "セッション記録に残る usage（API の利用量記録）を集計した値です。入力（input）はモデルへ送られた量、出力（output）は生成された量、推論（reasoning）はモデル内部の推論に使われた量です。キャッシュまわりは「キャッシュ」の項を見てください。"],
  ["スキル外", "スキルの格納場所（.github / .kiro / .agents の skills フォルダ配下）には入っていないのに、スキルから参照されているファイルです。.kiro/steering/ の文書など、複数のスキルから共有される文書が該当します。"],
  ["[スキル外ファイル一覧：このSkillの参照の連なりの外で、LLMに入力されたファイル] スキル外ファイル一覧", "このスキルの参照関係（SKILL.md からの参照の連なり）の外にあり、スキルフォルダの中にも無いファイルを、エージェントが読んだ記録です。スキルフォルダの中にある未参照のファイルは「未参照の読み取り」に分けて表示します。読取失敗と付いているものは、読み取りを試みて失敗した記録です。"],
  ["未参照の読み取り", "スキルフォルダの中に用意されているのに、SKILL.md からの参照の連なりには含まれていないファイルを読んだ記録です。フォルダを覗いて見つけるなど、参照を辿らずに読まれた可能性があるため、参照ツリーへの到達とは分けて表示します。読取失敗と付いているものは、読み取りを試みて失敗した記録です。"],
  ["[スキル起動回数：スキル本文が読み込まれ実行された回数] [読み込まれたセッション数：ファイルのデータがLLMに入力されたセッションの数] [同時読み込み一覧：同じセッションで一緒にLLMに入力されたファイルの組み合わせ] スキル別集計", "スキル別集計では、スキルごとの起動回数、ファイルごとに読み込まれたセッション数、同じセッションで一緒に読み込まれたファイルの組み合わせを示します。"],
  ["[常時コンテキスト量：指示の内容に関係なく、毎回LLMに入力される量] 常時コンテキスト量", "指示の内容に関係なく、毎回LLMに入力される量です。Skillのカタログ（名前と説明の一覧）や steering / AGENTS.md などが該当します。"],
  ["セッション／ターン", "セッションは1つのチャット（会話）全体、ターンはその中でのユーザーとエージェントの往復1回を指します。"],
];

/** 用語の説明（英語版）。GLOSSARY と同じ用語・同じ並びで対訳にする */
export const GLOSSARY_EN: [string, string][] = [
  ["[Arrival certainty: whether the record shows the file data was input to the LLM] Arrival certainty (high / medium / low)", "How certain the record lets us be that a file was actually read (reached). High: the record confirms the content was loaded into the model's context. Medium: a tool call that reads the file succeeded, but the record does not by itself prove the content entered the context. Low: the file is only mentioned in the conversation or the record, with no read recorded (whether it was read cannot be determined)."],
  ["[No record: no record was found that the file data was input to the LLM] No record", "No record about that file was found. It does not mean the file was not read (records cover a limited scope)."],
  ["[Arrival order: the order in which file data was input to the LLM] Arrival / arrival order", "A file being loaded into the context (or read) is called its arrival. The arrival order is the sequence of arrivals, numbered across the whole session."],
  ["[Skill activation: the skill body is loaded and executed] Skill activation", "A request matches a skill's description (or the skill is invoked by a slash command) and the SKILL.md body is loaded into the context. Skills are read by progressive disclosure: only the name and description (metadata) are always in context; the body (instructions) loads on activation, and bundled resources load when referenced."],
  ["Context", "Everything the model can refer to in a turn (system instructions, conversation history, loaded files, and so on). Its limit is the context window; near the limit, older content may be summarised or dropped."],
  ["[Cache read tokens: input served by reusing the prompt cache] [Cache write tokens: input stored for future reuse] [Fresh input tokens: input neither reused nor stored, processed anew] Cache", "A mechanism that reuses the part of the input shared with previous turns. Cache reads are input served by reuse; cache writes are input stored for future reuse. Caching does not enlarge the context window; it reduces the cost and time of sending the same content repeatedly."],
  ["[Context window occupancy: how much of the limit the input occupies, as amount and ratio] Context window occupancy (amount / ratio)", "How much of the context window was in use at the session's last turn. Usage is a token count; the ratio is its proportion of the limit."],
  ["[Credits consumed: usage recorded per turn in Kiro] Credit", "The unit of usage in Kiro. Not a token count: usage is charged and recorded per request (turn) in the session record's usage_summary. For Kiro sessions, SkillTrace shows this measured credit usage (no token breakdown is recorded)."],
  ["[Estimated tokens: approximate input amount computed from the file data] Estimated tokens", "A token count estimated from a file's character count. It differs from actual consumption and is meant as a size guide."],
  ["[Input tokens per turn: total amount input to the LLM that turn] [Output tokens: amount of text the LLM returned] [Reasoning tokens: amount the LLM spent thinking before replying] Measured usage", "Values aggregated from the usage records left in the session record. Input is what was sent to the model, output is what was generated, and reasoning is what the model's internal reasoning used. For caching, see the Cache entry."],
  ["Outside the skill", "A file that a skill references but that does not live inside a skill location (under the skills folders of .github / .kiro / .agents) — for example documents under .kiro/steering/ shared by several skills."],
  ["[Files read outside the skill: files input to the LLM outside this skill's reference chain] Files read outside the skill", "Records of the agent reading files that lie outside this skill's reference chain (from SKILL.md) and are not stored inside the skill folder either. Unreferenced files inside the folder are listed separately as unreferenced reads. Entries marked as failed reads are records of attempted reads that failed."],
  ["Reads inside the skill (unreferenced)", "Records of the agent reading files that are stored inside the skill folder but are not part of its reference chain (from SKILL.md). They may have been found by browsing the folder rather than by following a reference, so they are listed separately from arrivals in the reference tree. Entries marked as failed reads are records of attempted reads that failed."],
  ["[Skill activation count: how many times the skill body was loaded and executed] [Sessions read: number of sessions in which the file data was input to the LLM] [Co-reading: combinations of files input together in the same session] Skill totals", "Per-skill totals show activation counts, per-file sessions read, and co-reading combinations."],
  ["[Always-loaded context: amount input to the LLM every turn regardless of the request] Always-loaded context amount", "Input sent every turn regardless of the request, such as the skill catalog (names and descriptions) and steering / AGENTS.md."],
  ["Session / turn", "A session is one whole chat (conversation); a turn is one user–agent round trip within it."],
];

/** 言語に応じた用語集を返す */
export function glossaryFor(lang: Lang = "ja"): [string, string][] {
  return lang === "en" ? GLOSSARY_EN : GLOSSARY;
}

/** 割合をブロック文字のバーにする（█ が満ちた分、░ が残り）。
 *  ツリー行や文書のテキスト表現で、数値の大きさを目で比べられるようにする */
export function blockBar(ratio: number, width = 10): string {
  const c = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const filled = Math.round(c * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
}

// --- 記録文字列からのパス抽出 ---
// 以前は正規表現 /(?:[a-zA-Z]:)?(?:[\\/][^\\/:*?"<>|\s]+)+?\.(?:md|markdown|txt|json|ya?ml|toml|xml|csv)/g
// を使っていたが、遅延量指定子の再展開で入力長に対して二乗の計算量になる
// （監査 F2: 48 KB で約 4.8 秒）。同じ一致結果を返す線形な状態機械に置き換えた。
// 一致の形: 鎖 = （ドライブレター + ':'）?（区切り セグメント）+ の連なりの末尾に
// 拡張子が付いたもの。正規表現版の一致は鎖の中で最後に成立した拡張子まで
// 伸びるため、鎖を走査しながら最後の成立位置を覚え、鎖が閉じた時点で
// 確定させる。確定後は一致の直後から走査を再開する（matchAll と同じ）。
const PATH_EXTS = ["md", "markdown", "txt", "json", "yaml", "yml", "toml", "xml", "csv"];

function isPathSep(ch: string): boolean {
  return ch === "/" || ch === "\\";
}
function isPathSegChar(ch: string): boolean {
  return ch !== "\\" && ch !== "/" && ch !== ":" && ch !== "*" && ch !== "?" && ch !== '"' &&
    ch !== "<" && ch !== ">" && ch !== "|" && !/\s/.test(ch);
}
/** ドット位置から始まる拡張子の終わり（元の正規表現の選択順で最初に合うもの）。
 *  合わなければ -1 */
function pathExtEndAt(s: string, dot: number): number {
  for (const ext of PATH_EXTS) if (s.startsWith(ext, dot + 1)) return dot + 1 + ext.length;
  return -1;
}

export function extractRecordedPaths(s: string): string[] {
  const out: string[] = [];
  const n = s.length;
  let i = 0;
  let inChain = false;
  let chainStart = -1;
  let pendingDrive = false;
  let segLen = 0;
  let lastEnd = -1;

  const closeChain = (): boolean => {
    const hadEnd = lastEnd > 0;
    if (hadEnd) {
      out.push(s.slice(chainStart, lastEnd));
      i = lastEnd;
    }
    inChain = false;
    chainStart = -1;
    pendingDrive = false;
    segLen = 0;
    lastEnd = -1;
    return hadEnd;
  };

  while (i < n) {
    const c = s[i];
    if (!inChain) {
      if (isPathSep(c)) {
        inChain = true; chainStart = i; pendingDrive = false; segLen = 0; lastEnd = -1;
      } else if (/[a-zA-Z]/.test(c) && s[i + 1] === ":" && i + 2 < n && isPathSep(s[i + 2])) {
        inChain = true; chainStart = i; pendingDrive = true; segLen = 0; lastEnd = -1;
      }
      i++;
      continue;
    }
    if (isPathSep(c)) {
      if (pendingDrive) { pendingDrive = false; segLen = 0; i++; continue; }
      if (segLen === 0) {
        // 空セグメント: 鎖はここで閉じる。この区切り自体は次の鎖の開始になりうるため、
        // 一致が無かった場合は i を進めずに次の周回で鎖を開始する
        closeChain();
        continue;
      }
      segLen = 0; i++; continue;
    }
    if (c === ":") {
      if (pendingDrive && i === chainStart + 1) { i++; continue; }
      // 鎖はここで閉じる。直前の文字がドライブレターなら、そこから新しい鎖が始まる
      const restart = i > 0 && /[a-zA-Z]/.test(s[i - 1]) && i + 1 < n && isPathSep(s[i + 1]) ? i - 1 : -1;
      const hadEnd = closeChain();
      if (!hadEnd) i = restart >= 0 ? restart : i + 1;
      continue;
    }
    if (!isPathSegChar(c)) { closeChain(); continue; }
    if (c === "." && !pendingDrive && segLen > 0) {
      const end = pathExtEndAt(s, i);
      if (end > 0) lastEnd = end;
    }
    segLen++;
    i++;
  }
  if (inChain) closeChain();
  return out;
}
