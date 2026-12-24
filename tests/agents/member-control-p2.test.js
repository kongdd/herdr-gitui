import assert from "node:assert/strict";
import { test } from "node:test";
import { createControlClient } from "../../mods/gitui/discussion/discussion-client.js";
import { memberInfo, membershipLabel } from "../../mods/gitui/agents/pi-children.js";

function fixture() {
  const snapshot = { session: "session1", children: [], members: [], reorg: { version: 1, complete: true, tasks: 0, members: 0 } };
  const terminal = { address: "host/t1", state: "live", labels: {} };
  const calls = [];
  let response = { previewId: "p1", complete: true, members: [
    { memberId: "a", name: "同名", role: "worker", version: "v1", archived: false, eligible: true },
    { memberId: "b", name: "同名", role: "worker", version: "v2", archived: true, eligible: false },
  ] };
  const client = createControlClient({
    terminals: () => { terminal.labels["gitui.children"] = JSON.stringify(snapshot); return [terminal]; },
    machineOf: () => "host",
    exec: async (_command, args) => {
      calls.push(args);
      return { code: 0, stdout: JSON.stringify({ id: "roster", status: "idle", ok: true, result: response }) };
    },
  });
  return { client, snapshot, calls, respond: value => { response = value; } };
}

test("成员控制绑定实际预览及身份，不按同名选择", async () => {
  const f = fixture();
  const preview = await f.client.controlMembers("host/t1", "session1", { action: "preview" });
  assert.equal(preview.members.length, 2);
  assert.deepEqual(f.calls[0].slice(3), ["members", "session1", "roster", "t1", '{"action":"preview"}']);
  await assert.rejects(f.client.controlMembers("host/t1", "session1", { action: "archive", previewId: "p1", memberIds: ["b"] }));
  f.respond({ kept: 1, archived: 1, skipped: 0, recalled: 0 });
  assert.equal((await f.client.controlMembers("host/t1", "session1", { action: "archive", previewId: "p1", memberIds: ["a"] })).archived, 1);
  await assert.rejects(f.client.controlMembers("host/t1", "session1", { action: "archive", previewId: "p1", memberIds: ["a"] }));
});

test("截断及切换会话不能确认", async () => {
  const f = fixture();
  await f.client.controlMembers("host/t1", "session1", { action: "preview" });
  f.snapshot.membersTruncated = true;
  await assert.rejects(f.client.controlMembers("host/t1", "session1", { action: "archive", previewId: "p1", memberIds: ["a"] }));
  f.snapshot.session = "session2";
  await assert.rejects(f.client.controlMembers("host/t1", "session1", { action: "preview" }));
  assert.equal(f.calls.length, 1);
});

test("归档状态必须是完整一致的成员元组", () => {
  assert.deepEqual(memberInfo({ memberId: "a", memberState: "archived", managerId: null, assignable: false }),
    { memberState: "archived", managerId: null, assignable: false });
  assert.deepEqual(memberInfo({ memberId: "a", memberState: "archived", managerId: "boss", assignable: false }), {});
  assert.match(membershipLabel({ memberState: "archived" }), /已归档/);
});


test("异常计数与无效额外成员禁止确认", async () => {
  const f = fixture();
  await f.client.controlMembers("host/t1", "session1", { action: "preview" });
  f.snapshot.members = [{ memberId: "invalid" }];
  f.snapshot.reorg.members = 1;
  await assert.rejects(f.client.controlMembers("host/t1", "session1", { action: "archive", previewId: "p1", memberIds: ["a"] }));
  f.snapshot.members = []; f.snapshot.reorg.members = 0;
  f.respond({ kept: 1, archived: 0, skipped: 0, recalled: 1 });
  await assert.rejects(f.client.controlMembers("host/t1", "session1", { action: "archive", previewId: "p1", memberIds: ["a"] }));
});
