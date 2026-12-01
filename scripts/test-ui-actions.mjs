import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../apps/desktop/src/main.tsx", import.meta.url), "utf8");
const syntax = ts.createSourceFile("main.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let sendSource;
function visit(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === "send") sendSource = node.getText(syntax);
  ts.forEachChild(node, visit);
}
visit(syntax);
assert.ok(sendSource, "test the send handler used by the application entrypoint");

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => {resolve = done; reject = fail;});
  return {promise, resolve, reject};
}

function fixture(request) {
  const state = {text: "first message", error: "", sending: false};
  const requests = [];
  const context = vm.createContext({
    ready: true, busy: false, status: {dialogue_active: false}, text: state.text,
    sendingRef: {current: false},
    setError: value => state.error = value,
    setSending: value => state.sending = value,
    setText: value => state.text = typeof value === "function" ? value(state.text) : value,
    api: (...args) => {requests.push(args); return request.promise;},
  });
  const {outputText} = ts.transpileModule(sendSource, {
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS},
  });
  vm.runInContext(outputText, context);
  return {state, requests, send: () => context.send(),
    edit: value => {state.text = value; context.text = value;},
    disconnect: () => context.ready = false};
}

test("a pending message is sent once and its reply preserves a newer input draft", async () => {
  const request = deferred();
  const f = fixture(request);
  const first = f.send();
  const duplicate = f.send();
  assert.equal(f.requests.length, 1);
  f.edit("next message typed while sending");
  request.resolve({});
  await Promise.all([first, duplicate]);
  assert.equal(f.state.text, "next message typed while sending");
  assert.equal(f.state.sending, false);
});

test("a failed message keeps its input and releases the same-tick send lock for retry", async () => {
  const request = deferred();
  const f = fixture(request);
  const pending = f.send();
  request.reject(new Error("synthetic request failure"));
  await pending;
  assert.equal(f.state.text, "first message");
  assert.match(f.state.error, /synthetic request failure/);
  assert.equal(f.state.sending, false);
  await f.send();
  assert.equal(f.requests.length, 2);
});

test("successful sending clears only the submitted draft and requires an active connection", async () => {
  const request = deferred();
  const f = fixture(request);
  const pending = f.send();
  request.resolve({});
  await pending;
  assert.equal(f.state.text, "");
  f.edit("not connected");
  f.disconnect();
  await f.send();
  assert.equal(f.requests.length, 1);
});
