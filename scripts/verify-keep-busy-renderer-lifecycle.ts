// Disposable Electron + real TaskBoard CAS fixture. Never points at the live board or driver.
// Bundle with bun build --target=node --format=cjs --external electron; run the bundle as
// the app entry in a copy of the installed Electron runtime with T3_CAPACITY_FIXTURE_ROOT set.
import { app, BrowserWindow, ipcMain, session } from "electron";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { CaffyScheduler } from "../apps/desktop/src/app/CaffyScheduler";
import { TaskBoardWorkCoordinator } from "../apps/desktop/src/app/TaskBoardWorkCoordinator";
import {
  CHATGPT_ACTIVITY_EXPRESSION,
  type ChatGPTActivityState,
} from "../apps/web/src/components/sidebar/chatGPTActivity";
import { observedChatGPTWorkingIds } from "../apps/web/src/components/sidebar/chatGPTCapacityObservation";

const root = process.env.T3_CAPACITY_FIXTURE_ROOT;
if (
  !root ||
  !fs.existsSync(path.join(root, "fixture-only.marker")) ||
  process.env.T3CODE_REPO_ROOT !== root ||
  process.env.APPDATA !== path.join(root, "appdata")
) {
  throw new Error("Refusing to run without the isolated fixture marker, repo root, and APPDATA.");
}
const board = path.join(root, "CanaryBoard", "Tasks");
const cli = process.env.TASKBOARD_CLI!;
const evidence = path.join(root, "fixture-result.json");
const log: unknown[] = [];
const stateDir = path.join(root, "state");
fs.mkdirSync(stateDir, { recursive: true });
app.setPath("userData", path.join(root, "electron-profile"));
app.disableHardwareAcceleration();
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const queue = () =>
  JSON.parse(
    execFileSync(cli, ["--root", board, "--json", "task", "queue", "list"], {
      encoding: "utf8",
      windowsHide: true,
    }),
  ).items[0];
const claims = () =>
  fs.existsSync(path.join(root, "claims.ndjson"))
    ? fs.readFileSync(path.join(root, "claims.ndjson"), "utf8").trim().split("\n").filter(Boolean)
        .length
    : 0;
const deliveries = {
  subscribeTransitions: () => {},
  setDispatchAdmission: () => {},
  setDispatchPermission: () => {},
  resumeAllowed: () => {},
} as unknown as ConstructorParameters<typeof CaffyScheduler>[1];
const request = (async (input: { type: string }) => {
  if (input.type !== "t3.threads") throw new Error("No live driver in this fixture");
  return {
    ok: true,
    data: { environmentId: "fixture-env", threads: [{ id: "native-worker", status: "running" }] },
  };
}) as ConstructorParameters<typeof CaffyScheduler>[2];

async function run() {
  const scheduler = new CaffyScheduler(
    stateDir,
    deliveries,
    request,
    { start: () => 1, stop: () => {} },
    () => {
      throw Error("Shutdown forbidden");
    },
  );
  const dispatcher = new TaskBoardWorkCoordinator(stateDir, scheduler);
  // Deterministic manual pumps of the actual coordinator; no live subscriptions.
  (dispatcher as unknown as { running: boolean }).running = true;
  (dispatcher as unknown as { requestFollowupPump(): void }).requestFollowupPump = () => {};
  scheduler.policy({ keepT3Busy: true, maxWorking: 2 });
  const capture = async (label: string) => {
    const capacity = await scheduler.capacity();
    const item = queue();
    log.push({ label, capacity, state: item.state, claim: item.claimedBy, claims: claims() });
    return capacity;
  };
  const waitCapacity = async (
    predicate: (capacity: Awaited<ReturnType<CaffyScheduler["capacity"]>>) => boolean,
  ) => {
    for (let i = 0; i < 80; i++) {
      const current = await scheduler.capacity();
      if (predicate(current)) return current;
      await delay(100);
    }
    throw new Error("Timed out waiting for real observation");
  };
  let main: BrowserWindow | undefined;
  let guest: BrowserWindow | undefined;
  try {
    assert.equal(queue().state, "queued");
    // Intercept the ChatGPT origin locally. There are no provider credentials,
    // prompts, real conversations or external network requests.
    const partition = "t3-capacity-canary-" + randomUUID();
    const guestSession = session.fromPartition(partition);
    await guestSession.protocol.handle(
      "https",
      () =>
        new Response(
          '<html><body><main><textarea id="prompt-textarea"></textarea><button data-testid="stop-button">Stop</button></main></body></html>',
          { headers: { "content-type": "text/html" } },
        ),
    );
    guest = new BrowserWindow({
      show: false,
      webPreferences: { partition, backgroundThrottling: false },
    });
    await guest.loadURL("https://chatgpt.com/c/fixture");
    main = new BrowserWindow({
      show: false,
      webPreferences: {
        backgroundThrottling: false,
        nodeIntegration: true,
        contextIsolation: false,
        sandbox: false,
      },
    });
    let allowReports = true;
    let epoch = 0;
    main.webContents.on("did-start-navigation", (event) => {
      if (event.isMainFrame && !event.isSameDocument) {
        epoch++;
        scheduler.invalidateWorkingSnapshot();
      }
    });
    ipcMain.handle("fixture:probe", async (event) => {
      if (!main || event.sender !== main.webContents || !allowReports) return;
      const before = epoch;
      const at = Date.now();
      const activity = (await guest!.webContents.executeJavaScript(
        CHATGPT_ACTIVITY_EXPRESSION,
      )) as ChatGPTActivityState;
      if (before !== epoch || !allowReports) return;
      const ids = observedChatGPTWorkingIds(
        [{ id: "chatgpt-worker", intentionallyCold: false }],
        {
          "chatgpt-worker": { resident: true, capacityActivity: activity, capacityObservedAt: at },
        },
        Date.now(),
      );
      if (ids === undefined) scheduler.invalidateWorkingSnapshot("fixture");
      else scheduler.reportWorkingSnapshot(ids, "fixture");
    });
    const mainHtml =
      '<html><body><script>const {ipcRenderer}=require("electron"); const tick=()=>ipcRenderer.invoke("fixture:probe").catch(()=>{}); tick(); setInterval(tick, 1000);</script></body></html>';
    await main.loadURL("data:text/html," + encodeURIComponent(mainHtml));
    await waitCapacity((c) => c.chatGPTWorking === 1 && c.working === 2 && c.unknown === 0);
    const full = await capture("hidden-window-dom-probe");
    assert.equal(full.admissible, false);
    await dispatcher.pump();
    assert.equal(queue().state, "queued");

    // Stop reporting while the native driver remains online; let the 7s lease expire.
    allowReports = false;
    await delay(7_500);
    const stale = await capture("stale-lease");
    assert.equal(stale.chatGPTWorking, null);
    assert.equal(stale.admissible, false);
    await dispatcher.pump();
    assert.equal(claims(), 0);

    // Only the disposable main renderer reloads. The guest is not reloaded.
    const guestId = guest.webContents.id;
    await new Promise<void>((resolve) => {
      main!.webContents.once("did-finish-load", () => resolve());
      main!.webContents.reload();
    });
    const disconnected = await capture("renderer-reloaded-before-probe");
    assert.equal(disconnected.unknown, 1);
    await dispatcher.pump();
    assert.equal(claims(), 0);
    // A real DOM transition gives one available shared slot, and only the
    // ChatGPT count drops to zero (the native thread remains running).
    await guest.webContents.executeJavaScript(
      'document.querySelector("[data-testid=stop-button]").remove()',
    );
    allowReports = true;
    await waitCapacity((c) => c.chatGPTWorking === 0 && c.working === 1 && c.unknown === 0);
    const resumed = await capture("renderer-recovered-real-idle");
    assert.equal(resumed.admissible, true);
    assert.equal(guest.webContents.id, guestId);
    await dispatcher.pump();
    await capture("canary-claimed");
    assert.equal(queue().state, "working");
    assert.equal(queue().claimed, true);
    assert.equal(claims(), 1);
    allowReports = false;
    scheduler.invalidateWorkingSnapshot();
    await dispatcher.pump();
    allowReports = true;
    await waitCapacity((c) => c.unknown === 0);
    await dispatcher.pump();
    await capture("subsequent-pumps-no-duplicate");
    assert.equal(claims(), 1);
    fs.writeFileSync(
      evidence,
      JSON.stringify({ pass: true, versions: process.versions, log }, null, 2),
    );
  } finally {
    dispatcher.close();
    scheduler.close();
    ipcMain.removeHandler("fixture:probe");
    main?.destroy();
    guest?.destroy();
  }
}
void app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((error) => {
    fs.writeFileSync(
      evidence,
      JSON.stringify(
        { pass: false, error: String(error.stack ?? error), versions: process.versions, log },
        null,
        2,
      ),
    );
    app.exit(1);
  });
