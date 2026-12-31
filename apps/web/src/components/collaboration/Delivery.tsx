import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { AuthFilesystemReadScope, AuthFilesystemWriteScope } from "@t3tools/contracts/auth";
import type { DeliveryPreview, DeliveryRequest, Plan } from "@t3tools/contracts/collaboration";
import { getMessages, useGT } from "gt-react";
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
  const unavailable = !connected ? gt`请连接后再查看交付。` : !read ? gt`需要文件读取权限。` : null;
  if (unavailable)
    return (
      <ReviewPanel room={room} title={gt`交付差异`} compact={compact} close={close}>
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
  room = plan.room,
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
    return before === null ? gt`新增` : after === null ? gt`删除` : gt`修改`;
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
      if (action === "apply") setNotice(gt`已应用 ${{ count }} 个文件到会话工作树。`);
      if (action === "rollback") setNotice(gt`已撤销 ${{ count }} 个文件的变更。`);
    }
    setConfirm(false);
    setPaths([]);
    setLoading(null);
  };
  const failed = gt`无法核实操作结果，请刷新差异后再试。`;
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
      room={room}
      compact={compact || confirm}
      close={() => {
        if (!loading || loading === "preview") close();
      }}
      title={confirm ? (rollback ? gt`撤销已选变更` : gt`应用到工作树`) : gt`交付差异`}
      foot={
        confirm ? (
          <>
            <Button
              variant="secondary"
              size="lg"
              disabled={!!loading}
              onClick={() => setConfirm(false)}
            >{gt`返回检查`}</Button>
            <Button
              variant={rollback ? "destructive" : "default"}
              size="lg"
              className="flex-1"
              disabled={!ready}
              onClick={() => void submit(rollback ? "rollback" : "apply")}
            >
              {rollback ? gt`确认撤销` : gt`确认应用`}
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
              {gt`刷新差异`}
            </Button>
            {preview && (
              <>
                <span
                  className="self-center text-xs text-muted-foreground"
                  aria-live="polite"
                >{gt`已选 ${{ count: paths.length }} 个文件`}</span>
                <Button
                  size="lg"
                  className="flex-1"
                  disabled={!ready}
                  onClick={() => setConfirm(true)}
                >
                  {rollback ? gt`撤销已选变更` : gt`应用到工作树`}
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
              ? gt`正在读取交付…`
              : loading === "apply"
                ? gt`正在写入工作树…`
                : gt`正在撤销变更…`}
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
                {gt`会话工作树`} · {preview.branch ?? gt`分离的 HEAD`}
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
                {preview.warning}
              </div>
            )}
            {confirm ? (
              <>
                <span>
                  {rollback
                    ? gt`将还原下列文件中由你应用的变更。请确认目标工作树和文件。`
                    : gt`将下列文件的交付内容写入上面的工作树。不会自动提交或推送。`}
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
                  <span>{gt`只读预览。应用和撤销需要操作与文件写入权限。`}</span>
                ) : busy ? (
                  <span>{gt`会话正在工作或切换工作树，暂时只能预览。`}</span>
                ) : inactive ? (
                  <span>{gt`开发授权已变更，仅可撤销本人已应用的文件。`}</span>
                ) : (
                  <span className="text-xs text-muted-foreground">{gt`逐个勾选要处理的文件。应用和撤销请分开操作。`}</span>
                )}
                {!!preview.checks?.length && (
                  <div className="grid min-w-0 gap-2 rounded-lg border bg-muted/50 p-3 text-sm select-text">
                    <strong>{gt`验收命令结果`}</strong>
                    <CheckResults checks={preview.checks} />
                  </div>
                )}
                {!files.length && <span>{gt`本次交付没有文件差异。`}</span>}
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
                            aria-label={gt`选择 ${{ path }}`}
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
                            aria-label={gt`查看差异 · ${{ path }}`}
                            onClick={() => setFocus(path)}
                            className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 py-2 text-left text-sm"
                          >
                            <code className="min-w-0 flex-1 wrap-anywhere" dir="ltr">
                              {path}
                            </code>
                            <span
                              className={conflict ? "text-destructive" : "text-muted-foreground"}
                            >
                              {conflict ? gt`冲突` : applied ? gt`已应用` : changeLabel(file)}
                            </span>
                            {file.reason && file.reason !== preview.warning && (
                              <span className="w-full text-destructive">{file.reason}</span>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
                {current && (
                  <Suspense fallback={<span>{gt`正在加载差异…`}</span>}>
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
