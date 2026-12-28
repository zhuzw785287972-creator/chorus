import { OrcaImport } from "./OrcaImport";
import type { OrcaDirectory } from "@t3tools/contracts/ipc";
import { useAtomValue } from "@effect/atom-react";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { Checkbox } from "../ui/checkbox";
import { Select, SelectTrigger, SelectValue, SelectPopup, SelectItem } from "../ui/select";
import s from "./workspace.module.css";
import { useRef, useState, type ReactNode } from "react";
import { useGT } from "gt-react";
import {
  supervisorId,
  type Profile,
  type Scope,
  type CollaborationCommand,
  type CollaborationState,
} from "@t3tools/contracts/collaboration";
import {
  Bot,
  Camera,
  Braces,
  Bug,
  Check,
  CircleUserRound,
  ClipboardCheck,
  FileSearch,
  Tag,
  LayoutPanelTop,
  Pencil,
  PenTool,
  Plus,
  ScanEye,
  Search,
  Users,
  Workflow,
  X,
} from "lucide-react";
import { Button, InlineButton } from "../ui/button";
import {
  Autocomplete,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompletePopup,
} from "../ui/autocomplete";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { AgentModel, useCompanyProviders } from "./AgentModel";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { MAX_COMPRESSIBLE_SOURCE_BYTES } from "../../lib/imageCompression";
import { randomUUID } from "../../lib/utils";

const faces = [
  CircleUserRound,
  Bot,
  PenTool,
  Workflow,
  LayoutPanelTop,
  Braces,
  ScanEye,
  FileSearch,
  ClipboardCheck,
  Bug,
];
function defaultFace(p: Profile) {
  if (p.avatar) return p.avatar;
  if (p.lead) return 1;
  const role = p.name + p.role;
  if (/测试|质量|验收/.test(role)) return 8;
  if (/评审|审核/.test(role)) return 6;
  if (/前端/.test(role)) return 4;
  if (/后端|java/i.test(role)) return 5;
  if (/调查|bug/i.test(role)) return 9;
  if (/接口|设计师\s*2/.test(role)) return 3;
  if (/设计|方案/.test(role)) return 2;
  return 7;
}
export function Avatar({
  person,
  size = 30,
  face,
  hint,
}: {
  hint?: string;
  person?: Profile | undefined;
  size?: number;
  face?: number | undefined;
}) {
  const index = face ?? (person ? defaultFace(person) : 0);
  const Icon = faces[index] ?? Bot;
  const avatar = (
    <span
      aria-hidden="true"
      className={index ? s.av + " " + s["av" + index] : s.av}
      style={{ width: size, height: size }}
    >
      {person?.avatarImage ? (
        <img
          src={person.avatarImage}
          alt=""
          draggable={false}
          className="size-full rounded-[inherit] object-cover"
        />
      ) : (
        <Icon size={Math.round(size * 0.59)} strokeWidth={1.7} />
      )}
    </span>
  );
  return hint ? <SharedTooltipTrigger render={avatar} label={hint} side="bottom" /> : avatar;
}

async function readAvatar(file: File) {
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    const edge = Math.min(image.width, image.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(
      image,
      (image.width - edge) / 2,
      (image.height - edge) / 2,
      edge,
      edge,
      0,
      0,
      96,
      96,
    );
    return canvas.toDataURL("image/webp", 0.88);
  } finally {
    image.close();
  }
}

export function Modal({
  title,
  children,
  foot,
  close,
  wide = false,
  error,
}: {
  title: string;
  children: ReactNode;
  foot?: ReactNode;
  close: () => void;
  wide?: boolean;
  error?: string;
}) {
  const gt = useGT();
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup
        showCloseButton={false}
        bottomStickOnMobile={false}
        className={wide ? "max-w-[910px] overflow-hidden" : "max-w-[530px] overflow-hidden"}
      >
        <div className={s.collaborationWorkspace + " " + s.dialogBody}>
          <div className={s.surface + (wide ? " " + s.directory : "")}>
            <div className={s.head + " " + s.spread}>
              <DialogTitle>{title}</DialogTitle>
              <Button variant="ghost-muted" size="icon-sm" aria-label={gt`关闭`} onClick={close}>
                <X />
              </Button>
            </div>
            <div className={s.inner}>
              {children}
              {error && (
                <div className={s.errorMessage} role="alert">
                  {error}
                </div>
              )}
            </div>
            {foot && <div className={s.foot}>{foot}</div>}
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
const tagsOf = (p: Profile) => p.tags ?? (p.department ? [p.department] : []);
function RoleInput({
  suggestions,
  value,
  onChange,
}: {
  suggestions: readonly string[];
  value: string;
  onChange: (role: string) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState<string | null>(null);
  const roles = new Set(suggestions);
  roles.delete(value);
  const options = [...roles].filter((role) => role.toLowerCase().includes(query ?? ""));

  return (
    <Autocomplete
      items={options}
      mode="none"
      value={value}
      openOnInputClick
      open={query !== null && options.length > 0}
      onOpenChange={(open, { reason }) => {
        if (reason !== "input-change") setQuery(open ? "" : null);
      }}
      onValueChange={(role, { reason }) => {
        onChange(role);
        setQuery(reason === "input-change" ? role.trim().toLowerCase() : null);
      }}
    >
      <AutocompleteInput
        id="jobTitle"
        maxLength={48}
        placeholder={gt`选择或输入岗位`}
        showTrigger={roles.size > 0}
      />
      <AutocompletePopup className="w-(--anchor-width)">
        <AutocompleteList scrollAreaClassName="max-h-60">
          {options.map((role) => (
            <AutocompleteItem key={role} value={role}>
              <span className="min-w-0 wrap-anywhere" dir="auto">
                {role}
              </span>
            </AutocompleteItem>
          ))}
        </AutocompleteList>
      </AutocompletePopup>
    </Autocomplete>
  );
}

type View =
  | "directory"
  | "members"
  | "scope"
  | "history"
  | "company"
  | "owner"
  | "department"
  | "deleteDept"
  | "deletePerson"
  | Profile;
type Props = {
  data: CollaborationState;
  initial: View;
  close: () => void;
  send: (action: CollaborationCommand) => Promise<boolean>;
  error: string;
  clear: () => void;
};
export function Directory({ data, initial, close, send, error, clear }: Props) {
  const gt = useGT();
  const { agentName, modelName, environmentId } = useCompanyProviders();
  const local = useAtomValue(localEnvironmentIdAtom);
  const preview =
    local && local === environmentId ? window.desktopBridge?.previewOrcaDirectory : undefined;
  const [source, setSource] = useState<OrcaDirectory | null>(null);
  const [view, setView] = useState(initial);
  const [filter, setFilter] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [dept, setDept] = useState("");
  const [previous, setPrevious] = useState<string | null>(null);
  const [person, setPerson] = useState<Profile | null>(
    typeof initial === "object" ? initial : null,
  );
  const current = data.rooms.find((r) => r.id === data.room);
  const [enabled, setEnabled] = useState(data.enabled);
  const [memberScope, setMemberScope] = useState<Scope | null>(null);
  const [leadId, setLeadId] = useState(current?.manager ?? supervisorId);
  const [busy, setBusy] = useState(false);
  const avatarInput = useRef<HTMLInputElement>(null);
  const [avatarError, setAvatarError] = useState("");
  const manager =
    data.profiles.find((p) => p.id === leadId) ?? data.profiles.find((p) => p.id === supervisorId)!;
  const change = (v: View) => {
    clear();
    setAvatarError("");
    setView(v);
  };
  const edit = (p: Profile) => {
    setPerson(p);
    change(p);
  };
  const back = () => (initial === "directory" ? change("directory") : close());
  const apply = async (action: CollaborationCommand, onDone: () => void) => {
    if (busy) return;
    setBusy(true);
    if (await send(action)) onDone();
    setBusy(false);
  };
  const cancel = <Button variant="outline" size="sm" onClick={back}>{gt`取消`}</Button>;
  if (view === "owner")
    return (
      <Modal
        title={gt`个人资料`}
        close={close}
        foot={<Button size="sm" onClick={() => change("company")}>{gt`调度授权`}</Button>}
      >
        <div className={s.row}>
          <Avatar size={44} />
          <b>{gt`我`}</b>
        </div>
      </Modal>
    );
  if (view === "company")
    return (
      <Modal
        key="settings"
        title={gt`调度授权`}
        close={close}
        error={error}
        foot={
          <>
            {cancel}
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void apply({ kind: "grant", manager: manager.id, enabled }, close)}
            >{gt`保存`}</Button>
          </>
        }
      >
        {data.permissions.length > 1 && (
          <div className={s.formField}>
            <label className={s.field} htmlFor="grantManager">{gt`授权对象`}</label>
            <Select
              value={manager.id}
              onValueChange={(id) => {
                if (id) {
                  setLeadId(id);
                  setEnabled(data.permissions.find((x) => x.manager === id)?.enabled ?? false);
                }
              }}
            >
              <SelectTrigger id="grantManager" className="w-full">
                <SelectValue>{manager.name}</SelectValue>
              </SelectTrigger>
              <SelectPopup
                alignItemWithTrigger={false}
                className="w-[calc(var(--anchor-width)-2px)] wrap-anywhere"
              >
                {data.profiles
                  .filter((p) => p.lead)
                  .map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
              </SelectPopup>
            </Select>
          </div>
        )}
        <div className={s.row}>
          <Avatar person={manager} />
          <div>
            <strong>{manager.name}</strong>
            <div className={s.sm}>
              {manager.id === supervisorId ? gt`主助理` : gt`助理`} · {agentName(manager.model!)} ·{" "}
              {modelName(manager.model!)}
            </div>
          </div>
        </div>
        <hr className={s.line} />
        <label className={s.choose}>
          <Checkbox checked={enabled} onCheckedChange={setEnabled} />
          {gt`允许这位助理自主创建、复用和邀请 Agent`}
        </label>
        <div
          className={s.info}
        >{gt`授权后，助理可以跨标签调配 Agent，并维护未受保护的岗位规则。邀请仅限当前对话。撤销授权会停止新增调度，历史消息保留。开发须另行确认。`}</div>
      </Modal>
    );
  if (view === "members") {
    const workers = data.profiles.filter((p) => !p.lead);
    return (
      <Modal title={gt`会话成员与资料权限`} close={close} error={error}>
        <p className={s.sm}>{gt`Agent 只接收指定的内容。助理每次指派时可进一步缩小资料范围。`}</p>
        {workers.map((p) => {
          const bound = data.scopes.find((x) => x.person === p.id);
          return (
            <div key={p.id} className="flex items-center gap-3 py-1">
              <Avatar person={p} />
              <div className="min-w-0 flex-1">
                <strong className="block truncate">{p.name}</strong>
                <span className={s.sm}>
                  {!bound
                    ? p.role
                    : bound.access === "project"
                      ? gt`项目只读`
                      : bound.access === "brief"
                        ? gt`仅指令`
                        : gt`指定文件`}
                </span>
              </div>
              {bound ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setMemberScope(bound);
                    change("scope");
                  }}
                >{gt`资料权限`}</Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void apply({ kind: "member", room: data.room, person: p.id, join: true }, clear)
                  }
                >
                  <Plus />
                  {gt`邀请`}
                </Button>
              )}
            </div>
          );
        })}
        {!workers.length && (
          <div className={s.sm}>{gt`暂无可邀请的 Agent，可在 Agent 管理中新增。`}</div>
        )}
      </Modal>
    );
  }
  if (view === "scope" && memberScope) {
    const member = data.profiles.find((a) => a.id === memberScope.person);
    const backToMembers = () => change("members");
    const levels = {
      brief: gt`仅指令，不开放项目文件`,
      selected: gt`指定文件`,
      project: gt`项目只读`,
    };
    return (
      <Modal
        title={gt`资料权限`}
        error={error}
        close={close}
        foot={
          <>
            <Button
              variant="destructive-outline"
              data-left=""
              size="sm"
              disabled={busy}
              onClick={() =>
                void apply(
                  { kind: "member", room: data.room, person: memberScope.person, join: false },
                  backToMembers,
                )
              }
            >{gt`移出会话`}</Button>
            <Button size="sm" variant="outline" onClick={backToMembers}>{gt`取消`}</Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void apply(
                  {
                    kind: "scope",
                    room: data.room,
                    scope: {
                      ...memberScope,
                      files: memberScope.files.map((x) => x.trim()).filter(Boolean),
                    },
                  },
                  backToMembers,
                )
              }
            >{gt`保存权限`}</Button>
          </>
        }
      >
        <div className={s.row}>
          <Avatar person={member} />
          <strong>{member?.name}</strong>
        </div>
        {current?.global ? (
          <p className={s.sm}>{gt`全局对话不开放项目文件。`}</p>
        ) : (
          <div className={s.formField}>
            <label className={s.field} htmlFor="memberFiles">{gt`当前会话的代码范围`}</label>
            <Select
              value={memberScope.access}
              onValueChange={(v) => {
                if (v) setMemberScope({ ...memberScope, access: v });
              }}
            >
              <SelectTrigger className="w-full" id="memberFiles">
                <SelectValue>{levels[memberScope.access]}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {Object.entries(levels).map(([key, title]) => (
                  <SelectItem key={key} value={key}>
                    {title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
        {!current?.global && memberScope.access === "selected" && (
          <Textarea
            value={memberScope.files.join("\n")}
            rows={4}
            onChange={(e) => setMemberScope({ ...memberScope, files: e.target.value.split("\n") })}
            placeholder={gt`每行一个项目相对路径，不支持通配符`}
          />
        )}
        <label className={s.choose}>
          <Checkbox
            checked={memberScope.messages}
            onCheckedChange={(messages) => setMemberScope({ ...memberScope, messages })}
          />
          {gt`允许转交指定消息及其文件附件`}
        </label>
        <label className={s.choose}>
          <Checkbox
            checked={memberScope.images}
            onCheckedChange={(images) => setMemberScope({ ...memberScope, images })}
          />
          {gt`允许转交指定图片`}
        </label>
        <p className={s.sm}>{gt`已发送的资料无法撤回。保存后另起工作会话，原对话保留。`}</p>
      </Modal>
    );
  }
  if (view === "directory" && source && preview) {
    const leave = () => {
      if (!busy) {
        clear();
        setSource(null);
      }
    };
    return (
      <Modal key="import" title={gt`从 Orca 导入 · 预览`} close={leave} wide error={error}>
        <OrcaImport
          source={source}
          data={data}
          busy={busy}
          cancel={leave}
          submit={(action) =>
            void apply(action, () => {
              setSource(null);
              setFilter(null);
              setQuery("");
            })
          }
        />
      </Modal>
    );
  }
  const roleName = (p: Profile) =>
    p.lead && p.role === "主管" ? (p.id === supervisorId ? gt`主助理` : gt`助理`) : p.role;
  if (view === "directory") {
    const match = (p: Profile) =>
      filter === null || (filter ? tagsOf(p).includes(filter) : !tagsOf(p).length);
    const rows = data.profiles.filter(
      (p) =>
        match(p) &&
        [p.name, roleName(p)].some((v) => v.toLowerCase().includes(query.trim().toLowerCase())),
    );
    const group = (name: string | null, label: string, count: number) => {
      const Icon = name === null ? Bot : name ? Tag : Users;
      return (
        <button
          key={name === null ? "all-people" : "tag-" + name}
          className={s.plain + " " + s.deptItem + (filter === name ? " " + s.chosen : "")}
          aria-pressed={filter === name}
          onClick={() => {
            setFilter(name);
            setQuery("");
          }}
        >
          <Icon size={16} />
          <span className={s.fill + " " + s.cut}>{label}</span>
          <small>{count}</small>
        </button>
      );
    };
    const editDept = (name: string | null) => {
      setPrevious(name);
      setDept(name ?? "");
      change("department");
    };
    return (
      <Modal
        key="directory"
        title={gt`Agent 管理`}
        wide
        close={close}
        foot={
          <>
            <span className={s.sm + " " + s.fill}>
              <Users size={16} />
              {gt`共 ${{ count: data.profiles.length }} 个 Agent · 标签仅用于分类，不限制助理调配。`}
            </span>
            {preview && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  clear();
                  setBusy(true);
                  try {
                    setSource(await preview());
                  } catch {
                    setSource({
                      profiles: [],
                      error: gt`无法读取本机 Orca 的 Agent 档案。原有配置没有变化。`,
                    });
                  }
                  setBusy(false);
                }}
              >{gt`从 Orca 导入`}</Button>
            )}
          </>
        }
      >
        <div className={s.directoryBody}>
          <div className={s.deptPane}>
            <div className={s.spread}>
              <strong>{gt`标签`}</strong>
              <InlineButton data-link="" onClick={() => editDept(null)}>
                <Plus size={15} />
                {gt`新增标签`}
              </InlineButton>
            </div>
            <div className={s.deptList}>
              {group(null, gt`全部 Agent`, data.profiles.length)}
              {data.departments.map((d) =>
                group(d, d, data.profiles.filter((p) => tagsOf(p).includes(d)).length),
              )}
              {group("", gt`未打标签`, data.profiles.filter((p) => !tagsOf(p).length).length)}
            </div>
          </div>
          <section className={s.staffPane}>
            <div className={s.spread}>
              <div className={s.row + " " + s.fill}>
                <strong className={s.cut}>
                  {filter === null ? gt`全部 Agent` : filter || gt`未打标签`}
                </strong>
                {filter && (
                  <Button
                    variant="ghost-muted"
                    size="icon-sm"
                    aria-label={gt`编辑标签`}
                    onClick={() => editDept(filter)}
                  >
                    <Pencil />
                  </Button>
                )}
              </div>
              {filter === null && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    edit({
                      id: randomUUID(),
                      lead: true,
                      name: "",
                      role: gt`助理`,
                      model: manager.model,
                      soul: manager.soul,
                    })
                  }
                >
                  <Plus />
                  {gt`新增助理`}
                </Button>
              )}
              <Button
                size="sm"
                onClick={() =>
                  edit({
                    id: randomUUID(),
                    name: "",
                    role: "",
                    tags: filter ? [filter] : [],
                    avatar: 2,
                    model: null,
                    soul: "",
                  })
                }
              >
                <Plus />
                {gt`新增 Agent`}
              </Button>
            </div>
            <div className={s.query}>
              <Search size={16} />
              <Input
                nativeInput
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={gt`搜索 Agent 或岗位`}
              />
            </div>
            <div className={s.staffGrid + " " + s.headings}>
              <span>{gt`名称 / 岗位`}</span>
              <span>{gt`标签`}</span>
              <span>{gt`Agent / 模型`}</span>
            </div>
            <div className={s.staffRows}>
              {rows.map((p) => (
                <button
                  key={p.id}
                  aria-label={gt`编辑 ${{ name: p.name }}`}
                  className={s.plain + " " + s.staffGrid + " " + s.staffItem}
                  onClick={() => edit(p)}
                >
                  <span className={s.row}>
                    <Avatar person={p} />
                    <span className={s.fill}>
                      <strong className={s.cut}>{p.name}</strong>
                      {p.name !== roleName(p) && <small className={s.cut}>{roleName(p)}</small>}
                    </span>
                  </span>
                  <span className="flex min-w-0 flex-wrap gap-1">
                    {tagsOf(p).length ? (
                      tagsOf(p).map((tag) => (
                        <span
                          key={tag}
                          className="max-w-full rounded-md bg-muted px-1.5 py-0.5 text-xs wrap-anywhere"
                        >
                          {tag}
                        </span>
                      ))
                    ) : (
                      <small>{gt`未打标签`}</small>
                    )}
                  </span>
                  <span className={s.cut}>
                    {agentName(p.model ?? manager.model!)}
                    <small className={s.cut}>{p.model ? modelName(p.model) : gt`跟随助理`}</small>
                  </span>
                  <Pencil size={15} />
                </button>
              ))}
              {!rows.length && (
                <div className={s.staffEmpty + " " + s.sm}>
                  {query ? gt`没有匹配的 Agent` : gt`暂无 Agent，可新增或修改现有 Agent 的标签。`}
                </div>
              )}
            </div>
          </section>
        </div>
      </Modal>
    );
  }
  if (view === "department" || view === "deleteDept") {
    const remove = view === "deleteDept";
    return (
      <Modal
        key={view}
        title={remove ? gt`删除标签` : previous ? gt`编辑标签` : gt`新增标签`}
        close={close}
        error={error}
        foot={
          <>
            {previous && !remove && (
              <Button
                data-left=""
                variant="destructive-outline"
                size="sm"
                onClick={() => change("deleteDept")}
              >{gt`删除标签`}</Button>
            )}
            {cancel}
            <Button
              size="sm"
              disabled={busy || !dept.trim()}
              variant={remove ? "destructive" : "default"}
              onClick={() =>
                void apply(
                  { kind: "department", previous, name: remove ? null : dept.trim() },
                  () => {
                    setFilter(remove ? null : dept.trim());
                    setQuery("");
                    back();
                  },
                )
              }
            >
              {remove ? gt`确认删除` : gt`保存`}
            </Button>
          </>
        }
      >
        {remove ? (
          <p>{gt`删除「${{ name: previous ?? "" }}」后，Agent 和其他标签将保留。`}</p>
        ) : (
          <div className={s.formField}>
            <label className={s.field} htmlFor="deptName">{gt`标签名称`}</label>
            <Input
              id="deptName"
              value={dept}
              maxLength={48}
              onChange={(e) => setDept(e.target.value)}
              placeholder={gt`例如 后端开发`}
            />
          </div>
        )}
        <div className={s.info}>{gt`标签仅用于分类，调整标签不会改变 Agent 的对话或权限。`}</div>
      </Modal>
    );
  }
  if (!person) return null;
  const p = person,
    lead = !!p.lead,
    existing = data.profiles.some((a) => a.id === p.id);
  const uploadAvatar = async (file: File) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setAvatarError(gt`请选择 JPG、PNG 或 WebP 图片。`);
      return;
    }
    if (file.size > MAX_COMPRESSIBLE_SOURCE_BYTES) {
      setAvatarError(gt`图片过大，请选择 50 MB 以内的图片。`);
      return;
    }
    setAvatarError("");
    setBusy(true);
    try {
      const avatarImage = await readAvatar(file);
      setPerson((current) => (current?.id === p.id ? { ...current, avatarImage } : current));
    } catch {
      setAvatarError(gt`无法读取这张图片，请换一张重试。`);
    }
    setBusy(false);
  };
  const chooseFace = (avatar: number | null) => {
    setAvatarError("");
    setPerson({ ...p, avatar, avatarImage: null });
  };
  if (view === "history") {
    const versions = data.rules.filter((r) => r.person === p.id);
    return (
      <Modal title={gt`SOUL 版本记录`} close={() => change(p)} error={error}>
        <p
          className={s.sm}
        >{gt`每行是一段。你保存的改动自动保护，助理只能调整未保护的段落。回退会新增一个版本，历史记录保留。`}</p>
        {versions.map((v, i) => (
          <section key={v.version} className="border-b pb-3 last:border-0">
            <div className={s.spread}>
              <strong>
                v{v.version} ·{" "}
                {v.author === "user"
                  ? gt`我`
                  : (data.profiles.find((x) => x.id === v.author)?.name ?? gt`原助理`)}
              </strong>
              {i === 0 ? (
                <span className={s.sm}>{gt`当前版本`}</span>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void apply(
                      { kind: "restore", person: p.id, base: p.ruleVersion!, version: v.version },
                      back,
                    )
                  }
                >{gt`回退到此版`}</Button>
              )}
            </div>
            <div className={s.sm}>
              {new Date(v.at).toLocaleString()}
              {v.restored ? gt` · 回退自 v${{ n: v.restored }}` : ""}
            </div>
            {v.blocks.map((b) => (
              <p key={b.id} className="mt-2 text-sm [overflow-wrap:anywhere]">
                {b.protected && (
                  <span className="mr-1 rounded bg-muted px-1 text-xs text-muted-foreground">{gt`已保护`}</span>
                )}
                {b.text}
              </p>
            ))}
          </section>
        ))}
      </Modal>
    );
  }
  if (view === "deletePerson")
    return (
      <Modal
        key="delete"
        close={close}
        title={gt`删除 Agent`}
        error={error}
        foot={
          <>
            {cancel}
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => void apply({ kind: "remove", id: p.id }, back)}
            >{gt`确认删除`}</Button>
          </>
        }
      >
        {gt`确定从 Agent 列表和所有会话中移除「${{ name: p.name }}」？历史发言会保留。`}
      </Modal>
    );
  return (
    <Modal
      key={p.id}
      title={
        p.id === supervisorId
          ? gt`主助理设置`
          : lead
            ? existing
              ? gt`助理设置`
              : gt`新增助理`
            : existing
              ? gt`编辑 Agent`
              : gt`新增 Agent`
      }
      close={close}
      error={error}
      foot={
        <>
          {existing && p.id !== supervisorId && initial === "directory" && (
            <Button
              data-left=""
              variant="destructive-outline"
              size="sm"
              onClick={() => change("deletePerson")}
            >{gt`删除 Agent`}</Button>
          )}
          {cancel}
          <Button
            size="sm"
            disabled={busy || !p.name.trim() || !p.role.trim() || !p.soul.trim()}
            onClick={() =>
              void apply(
                {
                  kind: "save",
                  profile: { ...p, name: p.name.trim(), role: p.role.trim(), soul: p.soul.trim() },
                },
                () => {
                  if (filter !== null && !tagsOf(p).includes(filter)) setFilter(tagsOf(p)[0] ?? "");
                  setQuery("");
                  back();
                },
              )
            }
          >
            {existing ? gt`保存设置` : lead ? gt`添加助理` : gt`添加 Agent`}
          </Button>
        </>
      }
    >
      <div className={s.formField}>
        <div className="mb-3 flex items-center gap-3">
          <Avatar person={p} size={52} />
          <div className="min-w-0">
            <input
              ref={avatarInput}
              type="file"
              hidden
              aria-label={gt`选择头像图片`}
              accept="image/jpeg,image/png,image/webp"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void uploadAvatar(file);
              }}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => avatarInput.current?.click()}
              >
                <Camera />
                {p.avatarImage ? gt`更换头像` : gt`上传头像`}
              </Button>
              {(p.avatarImage || p.avatar) && (
                <InlineButton
                  data-link=""
                  disabled={busy}
                  onClick={() => chooseFace(null)}
                >{gt`恢复默认`}</InlineButton>
              )}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">{gt`JPG、PNG 或 WebP，自动居中裁剪为方形`}</div>
          </div>
        </div>
        {avatarError && (
          <div className={s.errorMessage} role="alert">
            {avatarError}
          </div>
        )}
        <div className={s.faces}>
          {faces.slice(1).map((Icon, i) => (
            <button
              key={Icon.displayName}
              className={
                s.plain +
                " " +
                s.face +
                (!p.avatarImage && defaultFace(p) === i + 1 ? " " + s.chosen : "")
              }
              aria-label={gt`头像 ${{ number: i + 1 }}`}
              aria-pressed={!p.avatarImage && defaultFace(p) === i + 1}
              disabled={busy}
              onClick={() => chooseFace(i + 1)}
            >
              <Avatar face={i + 1} />
            </button>
          ))}
        </div>
      </div>
      <div className={s.staffFields}>
        <div>
          <label htmlFor="staffName" className={s.field}>{gt`Agent 名称`}</label>
          <Input
            id="staffName"
            value={p.name}
            maxLength={48}
            onChange={(e) => setPerson({ ...p, name: e.target.value })}
            placeholder={gt`输入 Agent 名称`}
          />
        </div>
        <div>
          <label htmlFor="jobTitle" className={s.field}>{gt`岗位`}</label>
          <RoleInput
            suggestions={data.profiles.map(roleName)}
            value={roleName(p)}
            onChange={(role) => setPerson({ ...p, role })}
          />
        </div>
      </div>
      {data.departments.length > 0 && (
        <div className={s.formField}>
          <label htmlFor="profileTags" className={s.field}>{gt`标签（可选，可多选）`}</label>
          <Select
            multiple
            value={[...tagsOf(p)]}
            onValueChange={(tags) => setPerson({ ...p, tags, department: tags[0] ?? null })}
          >
            <SelectTrigger className="w-full" id="profileTags" aria-label={gt`标签`}>
              <SelectValue>{tagsOf(p).join("、") || gt`未打标签`}</SelectValue>
            </SelectTrigger>
            <SelectPopup
              alignItemWithTrigger={false}
              className="w-[calc(var(--anchor-width)-2px)] wrap-anywhere"
            >
              {data.departments.map((tag) => (
                <SelectItem key={tag} value={tag}>
                  <span className="flex items-center justify-between gap-2">
                    {tag}
                    {tagsOf(p).includes(tag) && <Check aria-hidden />}
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      )}
      <div className={s.formField}>
        <div className={s.spread}>
          <span className={s.field}>{lead ? gt`Agent / 模型` : gt`日常对话 · Agent / 模型`}</span>
          {!lead &&
            (p.model ? (
              <InlineButton
                data-link=""
                onClick={() => setPerson({ ...p, model: null })}
              >{gt`跟随助理默认设置`}</InlineButton>
            ) : (
              <small className={s.sm}>{gt`跟随助理`}</small>
            ))}
        </div>
        <AgentModel
          value={p.model}
          inherit={current?.model ?? manager.model!}
          onChange={(model) => setPerson({ ...p, model })}
        />
      </div>
      {!lead && (
        <div className={s.formField}>
          <div className={s.spread}>
            <span className={s.field}>{gt`工作会话 · Agent / 模型`}</span>
            {p.workModel ? (
              <InlineButton
                data-link=""
                onClick={() => setPerson({ ...p, workModel: null })}
              >{gt`恢复跟随助理`}</InlineButton>
            ) : (
              <span className={s.sm}>{gt`跟随当前会话的助理`}</span>
            )}
          </div>
          <AgentModel
            value={p.workModel ?? null}
            inherit={current?.model ?? manager.model!}
            onChange={(workModel) => setPerson({ ...p, workModel })}
          />
        </div>
      )}
      <div className={s.formField}>
        <div className={s.spread}>
          <label className={s.field} htmlFor="soul">{gt`SOUL · 岗位规则`}</label>
          {existing && (
            <InlineButton data-link="" onClick={() => change("history")}>
              {gt`版本记录`} · v{p.ruleVersion}
            </InlineButton>
          )}
        </div>
        <Textarea
          id="soul"
          rows={4}
          value={p.soul}
          maxLength={12000}
          onChange={(e) => setPerson({ ...p, soul: e.target.value })}
          placeholder={gt`填写工作职责和要求`}
        />
      </div>
      <div className={s.sm}>
        {lead
          ? gt`这里设置助理的默认 Agent 和模型。对话里可单独切换模型。`
          : gt`你改过的段落自动保护。直接 @ Agent 使用日常模型，助理指派时使用工作模型。修改只影响新工作，已打开的会话保留。`}
      </div>
    </Modal>
  );
}
