import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildGraph, skillDirRelativePath } from "../core/graph";
import { buildKiroSessionTrace, listKiroSessions, parseKiroMessages, scanKiroActivationNames, scanKiroInvokedSkillNames } from "../core/kiro";
import { renderSessionHtml } from "../core/report";
import { renderSessionMarkdown, renderSessionHtmlFragment } from "../core/document";

// フィクスチャは実機プローブ（2026-11-07/08、kiro-probe）の本物の記録。
// 正解値: 起動=kiro-probe、読み取り=SKILL.md → level1 → level2、
// クレジット合計 0.8200442711442787、contextUsage は7回（最終 4.2921%）。
// 実機で確認した記録の性質: executionId はターン共通で、呼び出しと結果の
// 対応キーは toolCallId。disclose_context の tool_result は success=false
// だったが、起動の事実は tool_call 側で確定する。
const root = join(__dirname, "..", "..", "test-fixtures");
const kiroWorkspace = join(root, "kiro-workspace");
const kiroSkillDir = join(kiroWorkspace, ".kiro", "skills", "kiro-probe");
const messagesText = () => readFileSync(join(root, "kiro-messages.jsonl"), "utf8");

test("kiro sessions are listed from the v3 store layout", () => {
  const sessions = listKiroSessions(join(root, "kiro-home"));
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].id, "sess_6d826121-2e9a-4628-a998-cefab29517dd");
  assert.equal(sessions[0].title, "Kiro-Probe スキルで合言葉を確認");
  assert.equal(sessions[0].workspacePaths.length, 1);
  assert.ok(sessions[0].workspacePaths[0].endsWith("skilltrace-kiro-probe"));
});

test("kiro messages parse: activation, credits and context usage", () => {
  const parsed = parseKiroMessages(messagesText());
  assert.equal(parsed.health.skippedLines, 0);
  assert.equal(parsed.health.unknownRatio, 0);
  assert.deepEqual(parsed.activations.map(a => a.name), ["kiro-probe"]);
  assert.ok(Math.abs(parsed.creditsTotal - 0.8200442711442787) < 1e-12);
  assert.equal(parsed.creditTurns.length, 1);
  assert.equal(parsed.contextUsageSeries.length, 7);
  assert.ok(Math.abs((parsed.contextUsageSeries[6]?.ratio ?? 0) - 0.042921) < 1e-6);
  assert.ok(parsed.firstUserMessage.includes("kiro-probe"));
  // 呼び出しと結果は toolCallId で対応付く（ツール名が正しく引ける）
  const names = parsed.toolExecutions.map(t => t.toolName).sort();
  assert.deepEqual(names, ["disclose_context", "read_files", "read_files", "read_files", "search", "search", "search", "search"]);
  // disclose_context の結果だけ success=false（実記録どおり）
  assert.equal(parsed.toolExecutions.find(t => t.toolName === "disclose_context")?.success, false);
  assert.equal(parsed.toolExecutions.filter(t => t.success).length, 7);
});

test("kiro trace: grades and arrival order match the probe ground truth", () => {
  const parsed = parseKiroMessages(messagesText());
  const graph = buildGraph(kiroSkillDir, kiroWorkspace);
  const trace = buildKiroSessionTrace(parsed, [{ graph, skillDirAbs: kiroSkillDir, disclosed: true }], {
    sessionId: "sess_6d826121-2e9a-4628-a998-cefab29517dd",
    workspaceAbs: kiroWorkspace,
  });
  assert.equal(trace.source, "kiro");
  assert.equal(trace.skills.length, 1);
  assert.equal(trace.skills[0].skillName, "kiro-probe");
  const byName = new Map(trace.skills[0].nodes.map(n => [n.name, n]));
  // SKILL.md は disclose_context による開示で確度高（2026-11-08 決定）
  assert.equal(byName.get("SKILL.md")?.grade, "A");
  assert.equal(byName.get("level1.md")?.grade, "B");
  assert.equal(byName.get("level2.md")?.grade, "B");
  assert.equal(byName.get("SKILL.md")?.order, 1);
  assert.equal(byName.get("level1.md")?.order, 2);
  assert.equal(byName.get("level2.md")?.order, 3);
  assert.ok(Math.abs((trace.creditsTotal ?? 0) - 0.8200442711442787) < 1e-12);
  assert.ok(Math.abs((trace.lastContextUsageRatio ?? 0) - 0.042921) < 1e-6);
  assert.equal(trace.outsideReads.length, 0);
});

test("kiro trace: activated but undiscovered skills are named instead of vanishing", () => {
  const parsed = parseKiroMessages(messagesText());
  // スキルが現在のワークスペースで見つからない（parts が空）場合でも、
  // 起動の事実は名前とともに残り、「検出されませんでした」にはならない
  const trace = buildKiroSessionTrace(parsed, [], {
    sessionId: "sess_6d826121-2e9a-4628-a998-cefab29517dd",
    workspaceAbs: kiroWorkspace,
  });
  assert.equal(trace.skills.length, 0);
  assert.deepEqual(trace.undiscoveredSkills, ["kiro-probe"]);
  const html = renderSessionHtml(trace);
  assert.ok(html.includes("現在のワークスペースでは見つかりませんでした"));
  assert.ok(!html.includes("スキル起動は検出されませんでした"));
  const md = renderSessionMarkdown(trace);
  assert.ok(md.includes("現在のワークスペースでは見つかりませんでした"));
  assert.ok(md.includes("kiro-probe"));
  // スキルが見つかる通常ケースでは未発見は空
  const graph = buildGraph(kiroSkillDir, kiroWorkspace);
  const found = buildKiroSessionTrace(parsed, [{ graph, skillDirAbs: kiroSkillDir, disclosed: true }], {
    sessionId: "sess_6d826121-2e9a-4628-a998-cefab29517dd",
    workspaceAbs: kiroWorkspace,
  });
  assert.deepEqual(found.undiscoveredSkills, []);
  // ラベル用スキャン: 候補なしでも記録の起動名は拾える。候補照合版は従来どおり null
  assert.deepEqual(scanKiroActivationNames(join(root, "kiro-messages.jsonl")), ["kiro-probe"]);
  assert.equal(scanKiroInvokedSkillNames(join(root, "kiro-messages.jsonl"), []), null);
});

test("kiro summaries render credits and usage ratio instead of token tables", () => {
  const parsed = parseKiroMessages(messagesText());
  const graph = buildGraph(kiroSkillDir, kiroWorkspace);
  const trace = buildKiroSessionTrace(parsed, [{ graph, skillDirAbs: kiroSkillDir, disclosed: true }], {
    sessionId: "sess_6d826121-2e9a-4628-a998-cefab29517dd",
    workspaceAbs: kiroWorkspace,
  });
  const html = renderSessionHtml(trace);
  assert.ok(html.includes("クレジット実測"));
  assert.ok(html.includes("0.82"));
  assert.ok(html.includes("最終使用率 4.3%"));
  assert.ok(!html.includes("トークン実測")); // 用語集の「キャッシュ」項は共通表示なので対象外
  const md = renderSessionMarkdown(trace);
  assert.ok(md.includes("## クレジット実測"));
  assert.ok(md.includes("最終使用率 4.3%"));
  assert.ok(!md.includes("キャッシュ読取"));
});

test("kiro document: context section carries the transition (Issue #30)", () => {
  const parsed = parseKiroMessages(messagesText());
  const graph = buildGraph(kiroSkillDir, kiroWorkspace);
  const trace = buildKiroSessionTrace(parsed, [{ graph, skillDirAbs: kiroSkillDir, disclosed: true }], {
    sessionId: "sess_6d826121-2e9a-4628-a998-cefab29517dd",
    workspaceAbs: kiroWorkspace,
  });
  // フィクスチャには使用率スナップショットが7点ある（最終 4.2921%）
  assert.equal(trace.contextUsageSeries?.length, 7);
  const md = renderSessionMarkdown(trace);
  assert.ok(md.includes("推移（記録順）"));
  assert.ok(md.includes("最終 4.3%"));
  const frag = renderSessionHtmlFragment(trace);
  assert.ok(frag.includes("<svg"));
  assert.ok(frag.includes("<polyline"));
  assert.ok(frag.includes("最大 4.3%"));
});

test("kiro trace: a session without skill activation still shows context loads and credits", () => {
  const text = [
    { id: "s1", timestamp: "2026-11-07T15:00:00.000Z", payload: { type: "session_start", content: "" } },
    { id: "s2", timestamp: "2026-11-07T15:00:01.000Z", payload: { type: "user", content: "仕様を書いてください。" } },
    { id: "s3", timestamp: "2026-11-07T15:00:02.000Z", payload: { type: "steering_inclusion", documents: ["file:///c%3A/Users/masas/proj/AGENTS.md", "file:///c%3A/Users/masas/proj/.kiro/steering/product.md"], executionId: "e1", turnId: "e1" } },
    { id: "s4", timestamp: "2026-11-07T15:00:03.000Z", payload: { type: "tool_call", actionType: "read_files", args: { path: "c:\\Users\\masas\\proj\\notes.md", offset: null, limit: null }, executionId: "e1", toolCallId: "tc1" } },
    { id: "s5", timestamp: "2026-11-07T15:00:04.000Z", payload: { type: "tool_result", executionId: "e1", toolCallId: "tc1", success: true, content: "# notes" } },
    { id: "s6", timestamp: "2026-11-07T15:00:05.000Z", payload: { type: "session_metadata", key: "contextUsage", value: { usagePercentage: 12.5 }, executionId: "e1" } },
    { id: "s7", timestamp: "2026-11-07T15:00:06.000Z", payload: { type: "usage_summary", promptTurnSummaries: [{ unit: "credit", unitPlural: "credits", usage: 19.877, usedTools: ["read_file"] }], elapsedTime: 1000, status: "success", executionId: "e1", turnId: "e1", requestIds: [] } },
  ].map(o => JSON.stringify(o)).join("\n");
  const parsed = parseKiroMessages(text);
  assert.equal(parsed.inclusions.length, 1);
  assert.equal(parsed.activations.length, 0);
  const trace = buildKiroSessionTrace(parsed, [], { sessionId: "sess_y", workspaceAbs: kiroWorkspace });
  assert.equal(trace.skills.length, 0);
  assert.equal(trace.contextLoads?.length, 2);
  assert.equal(trace.contextLoads?.[0].path, "c:/Users/masas/proj/AGENTS.md");
  // 取り込みは「スキル外の読み取り」には混ぜない（読み取りだけが入る）
  assert.equal(trace.outsideReads.length, 1);
  assert.ok(Math.abs((trace.creditsTotal ?? 0) - 19.877) < 1e-9);
  const html = renderSessionHtml(trace);
  assert.ok(html.includes("常時コンテキスト"));
  assert.ok(html.includes("AGENTS.md"));
  assert.ok(html.includes("19.88"));
  assert.ok(html.includes("スキル起動は検出されませんでした"));
  // 最初に記録された使用率（最初の contextUsage = 12.5%）が常時コンテキストの節に併記される（Issue #9）
  // 画面サマリには文書コピー用の Markdown が script 内に埋め込まれるため、可視部分と断片を分けて検証する
  const visibleHtml = html.replace(/<script>[\s\S]*?<\/script>/g, "");
  assert.ok(visibleHtml.includes("最初に記録されたコンテキストウィンドウ占有率: 12.5%"));
  assert.ok(renderSessionHtmlFragment(trace).includes("最初に記録されたコンテキストウィンドウ占有率: 12.5%"));
  const md = renderSessionMarkdown(trace);
  assert.ok(md.includes("最初に記録されたコンテキストウィンドウ占有率: 12.5%"));
});

test("kiro trace: steering_inclusion documents give grade A", () => {
  const inclusion = JSON.stringify({
    id: "mx",
    timestamp: "2026-11-07T15:04:47.000Z",
    payload: {
      type: "steering_inclusion",
      documents: ["file:///c%3A/Users/masas/Downloads/skilltrace-kiro-probe/skilltrace-kiro-probe/.kiro/skills/kiro-probe/references/level2.md"],
      executionId: "9d980af8-b68b-4a68-bef7-5f7f9b289f25",
      turnId: "9d980af8-b68b-4a68-bef7-5f7f9b289f25",
    },
  });
  const lines = messagesText().trimEnd().split("\n");
  lines.splice(28, 0, inclusion); // level2 の読み取り（29行目）の直前に入れる
  const parsed = parseKiroMessages(lines.join("\n"));
  const graph = buildGraph(kiroSkillDir, kiroWorkspace);
  const trace = buildKiroSessionTrace(parsed, [{ graph, skillDirAbs: kiroSkillDir, disclosed: true }], {
    sessionId: "sess_x",
    workspaceAbs: kiroWorkspace,
  });
  const byName = new Map(trace.skills[0].nodes.map(n => [n.name, n]));
  assert.equal(byName.get("level2.md")?.grade, "A");
});

test("kiro trace: skill-relative read paths are attributed to nodes (Issue #62)", () => {
  // 読み取りパスがスキルフォルダ基準の相対パス（../references/…）で記録された
  // セッション。グラフにあるファイルはノードへ対応付き、「スキル外」に入らない。
  // グラフにないファイルと、ファイル名だけの断片は従来どおり「スキル外」のまま。
  const rows = [
    { id: "r1", timestamp: "2026-11-26T01:00:00.000Z", payload: { type: "session_start", content: "" } },
    { id: "r2", timestamp: "2026-11-26T01:00:01.000Z", payload: { type: "tool_call", actionType: "read_files", args: { path: "../references/level1.md", offset: null, limit: null }, executionId: "e1", toolCallId: "tc1" } },
    { id: "r3", timestamp: "2026-11-26T01:00:02.000Z", payload: { type: "tool_result", executionId: "e1", toolCallId: "tc1", success: true, content: "# level1" } },
    { id: "r4", timestamp: "2026-11-26T01:00:03.000Z", payload: { type: "tool_call", actionType: "read_files", args: { path: "../references/not-in-graph.md", offset: null, limit: null }, executionId: "e1", toolCallId: "tc2" } },
    { id: "r5", timestamp: "2026-11-26T01:00:04.000Z", payload: { type: "tool_result", executionId: "e1", toolCallId: "tc2", success: true, content: "# other" } },
    { id: "r6", timestamp: "2026-11-26T01:00:05.000Z", payload: { type: "tool_call", actionType: "read_files", args: { path: "../level2.md", offset: null, limit: null }, executionId: "e1", toolCallId: "tc3" } },
    { id: "r7", timestamp: "2026-11-26T01:00:06.000Z", payload: { type: "tool_result", executionId: "e1", toolCallId: "tc3", success: true, content: "# level2" } },
  ].map(o => JSON.stringify(o)).join("\n");
  const parsed = parseKiroMessages(rows);
  const graph = buildGraph(kiroSkillDir, kiroWorkspace);
  const trace = buildKiroSessionTrace(parsed, [{ graph, skillDirAbs: kiroSkillDir, disclosed: false }], {
    sessionId: "sess_rel",
    workspaceAbs: kiroWorkspace,
  });
  const byName = new Map(trace.skills[0].nodes.map(n => [n.name, n]));
  // ../references/level1.md は level1 ノードの読み取り（確度 B）になる
  assert.equal(byName.get("level1.md")?.grade, "B");
  // ファイル名だけに潰れる ../level2.md は level2 ノードに対応付かない
  assert.equal(byName.get("level2.md")?.grade, null);
  // 「スキル外」はグラフにない相対パスとファイル名だけの断片の2件
  assert.equal(trace.outsideReads.length, 2);
});

test("kiro english rendering: summary, matrix legend, markdown and copy are in English", () => {
  const parsed = parseKiroMessages(messagesText());
  const graph = buildGraph(kiroSkillDir, kiroWorkspace);
  const trace = buildKiroSessionTrace(parsed, [{ graph, skillDirAbs: kiroSkillDir, disclosed: true }], {
    sessionId: "sess_6d826121-2e9a-4628-a998-cefab29517dd",
    workspaceAbs: kiroWorkspace,
    lang: "en",
  });
  // 根拠も英語で組み立てられる
  const skillNode = trace.skills[0].nodes.find(n => n.name === "SKILL.md");
  assert.ok(skillNode?.evidence.startsWith("Skill activation via disclose_context"));
  const html = renderSessionHtml(trace, { lang: "en" });
  assert.ok(html.includes('<html lang="en">'));
  assert.ok(html.includes("Session summary"));
  assert.ok(html.includes("Credit usage"));
  assert.ok(html.includes("Tools used"));
  assert.ok(html.includes("Legend (tool groups): "));
  assert.ok(html.includes("Read / explore"));
  assert.ok(!html.includes("クレジット実測"));
  // ツリー内の確度バッジも英語になる（gradeBadge へ lang を渡す）
  assert.ok(html.includes('badge bA">High'));
  assert.ok(!html.includes("確度高"));
  const md = renderSessionMarkdown(trace, { lang: "en", includeNotes: true });
  assert.ok(md.includes("# Session summary"));
  assert.ok(md.includes("## Credit usage"));
  assert.ok(md.includes("## Glossary"));
  assert.ok(md.includes("Arrival certainty (high / medium / low)"));
  const frag = renderSessionHtmlFragment(trace, { lang: "en" });
  assert.ok(frag.includes("Legend (tool groups): "));
  assert.ok(!frag.includes("凡例"));
});

test("kiro listing: workspacePaths and rootPaths are unioned for skill discovery", () => {
  // マルチルートでは2つの記録が食い違うことがある。片方にしか無いルートの
  // スキルを「見つからない」と誤判定しないよう、和集合を探索対象にする
  const home = mkdtempSync(join(tmpdir(), "skilltrace-kiro-"));
  try {
    const dir = join(home, "sessions", "bucket1", "sess_00000000-0000-4000-8000-000000000001");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "session.json"), JSON.stringify({
      id: "sess_00000000-0000-4000-8000-000000000001", title: "multi",
      workspacePaths: ["C:/ws/rootA"], rootPaths: ["C:/ws/rootA", "C:/ws/rootB"],
    }));
    writeFileSync(join(dir, "messages.jsonl"), "");
    const sessions = listKiroSessions(home);
    assert.equal(sessions.length, 1);
    assert.deepEqual(sessions[0].workspacePaths, ["C:/ws/rootA", "C:/ws/rootB"]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("kiro trace: reads of unreferenced files inside the skill are split from outside reads", () => {
  // スキルフォルダ内に用意されているのに参照の連なりには無いファイルの読み取りは、
  // 「スキル外」ではなく「スキル内・未参照」に分ける（2026-11-27 の表示改善）。
  // 判定の下敷き: 絶対パスはフォルダ配下か、相対パスは実ファイルの存在で裏を取る
  const rootDir = mkdtempSync(join(tmpdir(), "skilltrace-unref-"));
  try {
    const ws = join(rootDir, "ws");
    const skillDir = join(ws, ".kiro", "skills", "demo-skill");
    mkdirSync(join(skillDir, "references", "docs"), { recursive: true });
    writeFileSync(join(skillDir, "SKILL.md"), "# Demo\n\nSee [a](references/a.md).\n");
    writeFileSync(join(skillDir, "references", "a.md"), "# A\n");
    writeFileSync(join(skillDir, "references", "docs", "guide.md"), "# Guide\n");
    writeFileSync(join(skillDir, "references", "CaseGuide.md"), "# Case Guide\n");

    assert.equal(skillDirRelativePath("demo-skill/references/docs/guide.md", skillDir), "references/docs/guide.md");
    assert.equal(skillDirRelativePath("references/docs/guide.md", skillDir), "references/docs/guide.md");
    assert.equal(skillDirRelativePath("guide.md", skillDir), null);
    assert.equal(skillDirRelativePath("demo-skill/references/none.md", skillDir), null);
    assert.equal(skillDirRelativePath("c:/elsewhere/notes.md", skillDir), null);
    // 配下でない絶対パスは、途中にスキル名と同じセグメントを含んでいても
    // スキル内と誤認しない（存在確認のフォールバックは相対パスだけ）
    assert.equal(skillDirRelativePath("/archive/demo-skill/references/docs/guide.md", skillDir), null);
    assert.equal(skillDirRelativePath("c:/archive/demo-skill/references/docs/guide.md", skillDir), null);
    // 記録パスは正規化で小文字化されるが、実名の大文字小文字が違っても
    // 実在すればスキル内と判定する（大文字小文字を区別する FS でも落とさない）
    assert.equal(skillDirRelativePath("references/caseguide.md", skillDir), "references/caseguide.md");
    assert.equal(skillDirRelativePath("demo-skill/references/caseguide.md", skillDir), "references/caseguide.md");
    // 大文字小文字だけが異なるフォルダが共存しても、候補をすべて辿って
    // 実在する側を見つける（最初に一致した候補だけで打ち切らない）
    mkdirSync(join(skillDir, "templates", "CaseA"), { recursive: true });
    mkdirSync(join(skillDir, "templates", "casea"), { recursive: true });
    writeFileSync(join(skillDir, "templates", "CaseA", "item.md"), "# Item\n");
    writeFileSync(join(skillDir, "templates", "casea", "decoy.md"), "# Decoy\n");
    assert.equal(skillDirRelativePath("templates/casea/item.md", skillDir), "templates/casea/item.md");
    assert.equal(skillDirRelativePath("templates/casea/decoy.md", skillDir), "templates/casea/decoy.md");

    const missingAbs = join(skillDir, "references", "docs", "missing.md").replace(/\\/g, "/");
    const rows = [
      { id: "u1", timestamp: "2026-11-27T01:00:00.000Z", payload: { type: "session_start", content: "" } },
      { id: "u2", timestamp: "2026-11-27T01:00:01.000Z", payload: { type: "tool_call", actionType: "read_files", args: { path: "../demo-skill/references/docs/guide.md", offset: null, limit: null }, executionId: "e1", toolCallId: "tc1" } },
      { id: "u3", timestamp: "2026-11-27T01:00:02.000Z", payload: { type: "tool_result", executionId: "e1", toolCallId: "tc1", success: true, content: "# Guide" } },
      { id: "u4", timestamp: "2026-11-27T01:00:03.000Z", payload: { type: "tool_call", actionType: "read_files", args: { path: missingAbs, offset: null, limit: null }, executionId: "e1", toolCallId: "tc2" } },
      { id: "u5", timestamp: "2026-11-27T01:00:04.000Z", payload: { type: "tool_result", executionId: "e1", toolCallId: "tc2", success: false, content: "" } },
      { id: "u6", timestamp: "2026-11-27T01:00:05.000Z", payload: { type: "tool_call", actionType: "read_files", args: { path: "c:\\Users\\someone\\other\\notes.md", offset: null, limit: null }, executionId: "e1", toolCallId: "tc3" } },
      { id: "u7", timestamp: "2026-11-27T01:00:06.000Z", payload: { type: "tool_result", executionId: "e1", toolCallId: "tc3", success: true, content: "# notes" } },
    ].map(o => JSON.stringify(o)).join("\n");
    const parsed = parseKiroMessages(rows);
    const graph = buildGraph(skillDir, ws);
    const trace = buildKiroSessionTrace(parsed, [{ graph, skillDirAbs: skillDir, disclosed: false }], {
      sessionId: "sess_unref",
      workspaceAbs: ws,
    });
    // スキル内・未参照は2件（実在する guide と、絶対パスで場所が示された missing）
    assert.equal(trace.unreferencedReads.length, 2);
    assert.ok(trace.unreferencedReads.some(r => r.path === "demo-skill/references/docs/guide.md"));
    const missing = trace.unreferencedReads.find(r => r.path.endsWith("missing.md"));
    assert.ok(missing && missing.failed);
    // フォルダ外は1件だけが従来どおり「スキル外」に残る
    assert.equal(trace.outsideReads.length, 1);
    assert.ok(trace.outsideReads[0].path.endsWith("notes.md"));
    // 表示でも見出しが分かれる
    const md = renderSessionMarkdown(trace);
    assert.ok(md.includes("スキル内（未参照）で読まれたファイル"));
    assert.ok(md.includes("スキル外で読まれたファイル"));
    const frag = renderSessionHtmlFragment(trace);
    assert.ok(frag.includes("スキル内（未参照）で読まれたファイル"));
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});
