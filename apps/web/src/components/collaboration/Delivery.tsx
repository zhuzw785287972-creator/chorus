import { collaborationNotice } from "@t3tools/client-runtime/collaboration-chat";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { AuthFilesystemReadScope, AuthFilesystemWriteScope } from "@t3tools/contracts/auth";
import type { DeliveryPreview, DeliveryRequest, Plan } from "@t3tools/contracts/collaboration";
import { getMessages, useGT, useMessages } from "gt-react";
import { Folder, GitBranch, RefreshCw } from "lucide-react";
import { lazy, Suspense, useState, useEffect, useEffectEvent } from "react";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { CheckResults } from "./CheckResults";
import { ReviewPanel, type ReviewLayout } from "./ReviewPanel";
import { useCompany } from "./Workspace";

const DeliveryDiff = lazy(() => import("./DeliveryDiff"));

type Subject = Pick<Plan, "room" | "seq" | "digest" | "title" | "version">;
type Request = (request: DeliveryRequest) => Promise<DeliveryPreview | string>;
type Action = DeliveryRequest["action"];

export function Delivery({
  plan,
  workspaceVersion,
  inactive,
  busy,
  compact,
  close,
}: ReviewLayout & {
  plan: Plan;
  workspaceVersion: number;
  inactive: boolean;
  busy: boolean;
}) {
  const { environmentId, allowed, operate, connected, room } = useCompany();
  const read = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const write = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const command = useAtomCommand(serverEnvironment.collaborationDelivery, { reportFailure: false });
  const gt = useGT();
  if (!environmentId || !allowed) return null;
  const request: Request = async (input) => {
    const result = await command({ environmentId, input });
    return result._tag === "Failure"
      ? atomCommandFailureMessage(result, await getMessages())
      : result.value;
  };
  const unavailable = !connected
    ? gt`Connect to view the delivery.`
    : !read
      ? gt`File read access is required.`
      : null;
  if (unavailable)
    return (
      <ReviewPanel room={room} title={gt`Delivery diff`} compact={compact} close={close}>
        <p className="p-5 text-muted-foreground">{unavailable}</p>
      </ReviewPanel>
    );
  return (
    <DeliveryControl
      room={room}
      compact={compact}
      close={close}
      key={JSON.stringify([
        environmentId,
        room,
        plan.room,
        plan.seq,
        plan.digest,
        workspaceVersion,
        write,
        operate,
        inactive,
        busy,
      ])}
      plan={plan}
      request={request}
      canWrite={operate && write}
      inactive={inactive}
      busy={busy}
    />
  );
}

export function DeliveryControl({
  plan,
  room,
  request,
  canWrite,
  inactive,
  busy,
  compact,
  close,
}: ReviewLayout & {
  room?: string;
  plan: Subject;
  request: Request;
  canWrite: boolean;
  inactive: boolean;
  busy: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [preview, setPreview] = useState<DeliveryPreview | null>(null);
  const [loading, setLoading] = useState<Action | null>("preview");
  const [paths, setPaths] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const files = preview?.files ?? [];
  const selected = files.filter((file) => paths.includes(file.path));
  const current = files.find((file) => file.path === focus) ?? files[0];
  const rollback = selected[0]?.state === "applied";
  const changeLabel = (file: DeliveryPreview["files"][number], undo = false) => {
    const before = undo ? file.after : file.before;
    const after = undo ? file.before : file.after;
    return before === null
      ? gt({ context: "File change type" })`Added`
      : after === null
        ? gt({ context: "File change type" })`Deleted`
        : gt({ context: "File change type" })`Modified`;
  };
  const writable = canWrite && !busy && !loading;
  const ready =
    writable &&
    selected.length > 0 &&
    selected.length === paths.length &&
    selected.every((file) =>
      rollback ? file.state === "applied" : file.state === "available" && !inactive,
    );
  const execute = (action: Action) => {
    return request({
      room: plan.room,
      seq: plan.seq,
      digest: plan.digest,
      action,
      ...(action !== "preview" && preview ? { revision: preview.revision, paths } : {}),
    });
  };
  const finish = (action: Action, response: DeliveryPreview | string) => {
    if (typeof response === "string") {
      setPreview(null);
      setFailure(response);
    } else {
      setPreview(response);
      const count = paths.length;
      if (action === "apply")
        setNotice(gt`Applied changes to the chat worktree. Files updated: ${{ count }}.`);
      if (action === "rollback") setNotice(gt`Reverted changes. Files updated: ${{ count }}.`);
    }
    setConfirm(false);
    setPaths([]);
    setLoading(null);
  };
  const failed = gt`Couldn’t verify the result. Refresh the diff and try again.`;
  const submit = async (action: Action) => {
    if (loading || (action !== "preview" && (!ready || !confirm || !preview))) return;
    if (action === "preview") setPreview(null);
    setLoading(action);
    setNotice("");
    setFailure("");
    finish(action, await execute(action).catch(() => failed));
  };
  const load = useEffectEvent(() => execute("preview").catch(() => failed));
  const readyPreview = useEffectEvent((result: DeliveryPreview | string) =>
    finish("preview", result),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 每次打开交付面板时按当前版本读取一次差异，写入仍需显式确认。
  useEffect(() => {
    let disposed = false;
    void load().then((result) => {
      if (!disposed) readyPreview(result);
    });
    return () => {
      disposed = true;
    };
  }, []);
  return (
    <ReviewPanel
      room={room ?? plan.room}
      compact={compact || confirm}
      close={() => {
        if (!loading || loading === "preview") close();
      }}
      title={
        confirm
          ? rollback
            ? gt`Revert selected changes`
            : gt`Apply to worktree`
          : gt`Delivery diff`
      }
      foot={
        confirm ? (
          <>
            <Button
              variant="secondary"
              size="lg"
              disabled={!!loading}
              onClick={() => setConfirm(false)}
            >{gt`Back to review`}</Button>
            <Button
              variant={rollback ? "destructive" : "default"}
              size="lg"
              className="flex-1"
              disabled={!ready}
              onClick={() => void submit(rollback ? "rollback" : "apply")}
            >
              {rollback ? gt`Confirm revert` : gt`Confirm and apply`}
            </Button>
          </>
        ) : (
          <>
            <Button
              data-left=""
              size="lg"
              variant="secondary"
              disabled={!!loading}
              onClick={() => void submit("preview")}
            >
              <RefreshCw />
              {gt`Refresh diff`}
            </Button>
            {preview && (
              <>
                <span
                  className="self-center text-xs text-muted-foreground"
                  aria-live="polite"
                >{gt`Files selected: ${{ count: paths.length }}`}</span>
                <Button
                  size="lg"
                  className="flex-1"
                  disabled={!ready}
                  onClick={() => setConfirm(true)}
                >
                  {rollback ? gt`Revert selected changes` : gt`Apply to worktree`}
                </Button>
              </>
            )}
          </>
        )
      }
    >
      <div className="grid min-w-0 auto-rows-max grid-cols-[minmax(0,1fr)] gap-4 p-5 text-sm">
        <header className="flex items-center gap-2">
          <strong className="min-w-0 flex-1 text-lg font-semibold">{plan.title}</strong>
          <span className="text-xs text-muted-foreground">v{plan.version}</span>
        </header>
        {loading && (
          <span role="status">
            {loading === "preview"
              ? gt`Loading delivery…`
              : loading === "apply"
                ? gt`Writing to worktree…`
                : gt`Reverting changes…`}
          </span>
        )}
        {failure && (
          <span role="alert" className="text-destructive">
            {failure}
          </span>
        )}
        {notice && (
          <span role="status" className="font-medium">
            {notice}
          </span>
        )}
        {preview && (
          <>
            <div className="-mt-2 grid min-w-0 gap-2 text-xs text-muted-foreground select-text">
              <span className="flex items-center gap-2">
                <GitBranch className="size-3.5 shrink-0" />
                {gt`Chat worktree`} ·{" "}
                {preview.branch ?? gt({ context: "Worktree branch state" })`Detached HEAD`}
              </span>
              <span className="flex min-w-0 items-start gap-2">
                <Folder className="mt-0.5 size-3.5 shrink-0" />
                <code dir="ltr" className="min-w-0 wrap-anywhere">
                  {preview.root}
                </code>
              </span>
            </div>
            {preview.warning && (
              <div role="alert" className="text-xs text-warning-foreground">
                {collaborationNotice(preview.warning, m)}
              </div>
            )}
            {confirm ? (
              <>
                <span>
                  {rollback
                    ? gt`This will revert the changes you applied to the files below. Check the target worktree and files.`
                    : gt`This will write the delivered changes to the worktree above. Nothing will be committed or pushed automatically.`}
                </span>
                <ul className="list-inside list-disc font-mono text-xs wrap-anywhere select-text">
                  {selected.map((file) => (
                    <li key={file.path}>
                      <span className="text-muted-foreground">
                        {changeLabel(file, rollback)} ·{" "}
                      </span>
                      <code dir="ltr">{file.path}</code>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <>
                {!canWrite ? (
                  <span>{gt`Read-only preview. Applying or reverting changes requires permission to perform actions and write files.`}</span>
                ) : busy ? (
                  <span>{gt`Preview only while this chat is active or switching worktrees.`}</span>
                ) : inactive ? (
                  <span>{gt`Development permissions changed. You can only revert files you applied yourself.`}</span>
                ) : (
                  <span className="text-xs text-muted-foreground">{gt`Select files individually. Apply and revert changes separately.`}</span>
                )}
                {!!preview.checks?.length && (
                  <div className="grid min-w-0 gap-2 rounded-lg border bg-muted/50 p-3 text-sm select-text">
                    <strong>{gt`Acceptance test results`}</strong>
                    <CheckResults checks={preview.checks} />
                  </div>
                )}
                {!files.length && <span>{gt`No file changes in this delivery.`}</span>}
                {!!files.length && (
                  <div className="max-h-48 min-w-0 divide-y overflow-y-auto rounded-lg border">
                    {files.map((file) => {
                      const checked = paths.includes(file.path);
                      const applied = file.state === "applied";
                      const conflict = file.state === "conflict";
                      const disabled =
                        !writable ||
                        conflict ||
                        (!applied && inactive) ||
                        (!!paths.length && applied !== rollback);
                      const path = file.path;
                      return (
                        <div
                          key={path}
                          className={
                            "flex items-start gap-2 px-2.5 " +
                            (file === current ? "bg-muted/60" : "")
                          }
                        >
                          <Checkbox
                            className="mt-2.5"
                            aria-label={gt`Select ${{ path }}`}
                            checked={checked}
                            disabled={disabled}
                            onCheckedChange={(value) => {
                              setPaths(value ? [...paths, path] : paths.filter((p) => p !== path));
                              setFocus(path);
                            }}
                          />
                          <button
                            type="button"
                            aria-pressed={current === file}
                            aria-label={gt`View diff · ${{ path }}`}
                            onClick={() => setFocus(path)}
                            className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 py-2 text-left text-sm"
                          >
                            <code className="min-w-0 flex-1 wrap-anywhere" dir="ltr">
                              {path}
                            </code>
                            <span
                              className={conflict ? "text-destructive" : "text-muted-foreground"}
                            >
                              {conflict
                                ? gt`Conflict`
                                : applied
                                  ? gt({ context: "Changes applied to the worktree" })`Applied`
                                  : changeLabel(file)}
                            </span>
                            {file.reason && file.reason !== preview.warning && (
                              <span className="w-full text-destructive">
                                {collaborationNotice(file.reason, m)}
                              </span>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
                {current && (
                  <Suspense fallback={<span>{gt`Loading diff…`}</span>}>
                    <DeliveryDiff file={current} />
                  </Suspense>
                )}
              </>
            )}
          </>
        )}
      </div>
    </ReviewPanel>
  );
}
