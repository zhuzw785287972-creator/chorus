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
  Building2,
  CircleUserRound,
  ClipboardCheck,
  FileSearch,
  Folder,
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
  const [company, setCompany] = useState(data.company);
  const [enabled, setEnabled] = useState(data.enabled);
  const [memberScope, setMemberScope] = useState<Scope | null>(null);
  const [leadId, setLeadId] = useState(
    data.rooms.find((r) => r.id === data.room)?.manager ?? supervisorId,
  );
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
        foot={<Button size="sm" onClick={() => change("company")}>{gt`授权设置`}</Button>}
      >
        <div className={s.row}>
          <Avatar size={44} />
          <div>
            <b>{gt`我`}</b>
            <div className={s.sm}>
              {data.company} · {gt`公司所有者`}
            </div>
          </div>
        </div>
      </Modal>
    );
  if (view === "company")
    return (
      <Modal
        key="settings"
        title={gt`公司与授权`}
        close={close}
        error={error}
        foot={
          <>
            {cancel}
            <Button
              size="sm"
              disabled={busy || !company.trim()}
              onClick={() =>
                void apply(
                  { kind: "grant", manager: manager.id, company: company.trim(), enabled },
                  close,
                )
              }
            >{gt`保存`}</Button>
          </>
        }
      >
        <div className={s.row}>
          <Building2 />
          <strong>{gt`研发协作`}</strong>
        </div>
        <div className={s.formField}>
          <label className={s.field} htmlFor="companyName">{gt`公司名称`}</label>
          <Input
            id="companyName"
            maxLength={48}
            value={company}
            onChange={(e) => setCompany(e.target.value)}
          />
        </div>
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
              <SelectPopup alignItemWithTrigger={false}>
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
              {manager.id === supervisorId ? gt`默认主管` : gt`主管`} · {agentName(manager.model!)}{" "}
              · {modelName(manager.model!)}
            </div>
          </div>
        </div>
        <hr className={s.line} />
        <label className={s.choose}>
          <Checkbox checked={enabled} onCheckedChange={setEnabled} />
          {gt`一次性授权主管创建、复用和邀请员工参与讨论`}
        </label>
        <div
          className={s.info}
        >{gt`授权仅对所选主管生效，可跨部门选人、维护未保护的员工岗位规则。员工只加入当前群聊。撤销后停止新增调度，历史消息保留。开发须另行确认。`}</div>
      </Modal>
    );
  if (view === "members") {
    const workers = data.profiles.filter((p) => !p.lead);
    return (
      <Modal title={gt`群成员与资料权限`} close={close} error={error}>
        <p className={s.sm}>{gt`员工只接收指定的内容。主管每次指派时可进一步缩小资料范围。`}</p>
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
          <div className={s.sm}>{gt`员工池暂无普通员工，可在员工管理中新增。`}</div>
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
            >{gt`移出群聊`}</Button>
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
        <div className={s.formField}>
          <label className={s.field} htmlFor="memberFiles">{gt`本群的代码范围`}</label>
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
        {memberScope.access === "selected" && (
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
          {gt`允许转交指定的本群消息`}
        </label>
        <label className={s.choose}>
          <Checkbox
            checked={memberScope.images}
            onCheckedChange={(images) => setMemberScope({ ...memberScope, images })}
          />
          {gt`允许转交指定图片`}
        </label>
        <p
          className={s.sm}
        >{gt`已发送的资料无法撤回。保存后另起工作会话，原对话保留。开发还需对应方案获得确认。`}</p>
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
  if (view === "directory") {
    const workers = data.profiles.filter((p) => !p.lead);
    const match = (p: Profile) => filter === null || (!p.lead && (p.department ?? "") === filter);
    const rows = data.profiles.filter(
      (p) =>
        match(p) &&
        [p.name, p.role].some((v) => v.toLowerCase().includes(query.trim().toLowerCase())),
    );
    const group = (name: string | null, label: string, count: number) => {
      const Icon = name === null ? Bot : name ? Folder : Users;
      return (
        <button
          key={name ?? "all-people"}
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
        title={gt`员工管理`}
        wide
        close={close}
        foot={
          <>
            <span className={s.sm + " " + s.fill}>
              <Users size={16} />
              {gt`${{ name: data.company }} · ${{ count: data.profiles.length }} 人　部门仅分类，主管可跨部门调配。`}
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
                      error: gt`无法读取本机 Orca 员工档案。原有配置没有变化。`,
                    });
                  } finally {
                    setBusy(false);
                  }
                }}
              >{gt`从 Orca 导入`}</Button>
            )}
          </>
        }
      >
        <div className={s.directoryBody}>
          <div className={s.deptPane}>
            <div className={s.spread}>
              <strong>{gt`部门`}</strong>
              <InlineButton data-link="" onClick={() => editDept(null)}>
                <Plus size={15} />
                {gt`新增部门`}
              </InlineButton>
            </div>
            <div className={s.deptList}>
              {group(null, gt`全部员工`, data.profiles.length)}
              {data.departments.map((d) =>
                group(d, d, workers.filter((p) => p.department === d).length),
              )}
              {group("", gt`未分配`, workers.filter((p) => !p.department).length)}
            </div>
          </div>
          <section className={s.staffPane}>
            <div className={s.spread}>
              <div className={s.row + " " + s.fill}>
                <strong className={s.cut}>
                  {filter === null ? gt`全部员工` : filter || gt`未分配`}
                </strong>
                {filter && (
                  <Button
                    variant="ghost-muted"
                    size="icon-sm"
                    aria-label={gt`编辑部门`}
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
                      role: gt`主管`,
                      model: manager.model,
                      soul: manager.soul,
                    })
                  }
                >
                  <Plus />
                  {gt`新增主管`}
                </Button>
              )}
              <Button
                size="sm"
                onClick={() =>
                  edit({
                    id: randomUUID(),
                    name: "",
                    role: "",
                    department: filter || null,
                    avatar: 2,
                    model: null,
                    soul: "",
                  })
                }
              >
                <Plus />
                {gt`新增员工`}
              </Button>
            </div>
            <div className={s.query}>
              <Search size={16} />
              <Input
                nativeInput
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={gt`搜索员工或岗位`}
              />
            </div>
            <div className={s.staffGrid + " " + s.headings}>
              <span>{gt`员工 / 岗位`}</span>
              <span>{gt`部门`}</span>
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
                      {p.name !== p.role && <small className={s.cut}>{p.role}</small>}
                    </span>
                  </span>
                  <span className={s.cut}>{p.lead ? "–" : p.department || gt`未分配`}</span>
                  <span className={s.cut}>
                    {agentName(p.model ?? manager.model!)}
                    <small className={s.cut}>{p.model ? modelName(p.model) : gt`跟随主管`}</small>
                  </span>
                  <Pencil size={15} />
                </button>
              ))}
              {!rows.length && (
                <div className={s.staffEmpty + " " + s.sm}>
                  {query ? gt`没有匹配的员工` : gt`暂无员工，可新增员工或编辑已有员工的部门。`}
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
        title={remove ? gt`删除部门` : previous ? gt`编辑部门` : gt`新增部门`}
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
              >{gt`删除部门`}</Button>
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
          <p>{gt`删除「${{ name: previous ?? "" }}」后，原部门员工将归入未分配。`}</p>
        ) : (
          <div className={s.formField}>
            <label className={s.field} htmlFor="deptName">{gt`部门名称`}</label>
            <Input
              id="deptName"
              value={dept}
              maxLength={48}
              onChange={(e) => setDept(e.target.value)}
              placeholder={gt`例如 基础架构部`}
            />
          </div>
        )}
        <div
          className={s.info}
        >{gt`部门仅用于分类，调整部门不会改变员工的群聊、工作会话或权限。`}</div>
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
    } finally {
      setBusy(false);
    }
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
        >{gt`每行是一段。你保存的改动自动保护，主管只能调整未保护的段落。回退会新增一个版本，历史记录保留。`}</p>
        {versions.map((v, i) => (
          <section key={v.version} className="border-b pb-3 last:border-0">
            <div className={s.spread}>
              <strong>
                v{v.version} ·{" "}
                {v.author === "user"
                  ? gt`我`
                  : (data.profiles.find((x) => x.id === v.author)?.name ?? gt`原主管`)}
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
        title={gt`删除员工`}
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
        {gt`确定从员工池和群聊中移除「${{ name: p.name }}」？历史发言会保留。`}
      </Modal>
    );
  return (
    <Modal
      key={p.id}
      title={
        lead ? (existing ? gt`主管设置` : gt`新增主管`) : existing ? gt`编辑员工` : gt`新增员工`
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
            >{gt`删除员工`}</Button>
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
                  if (filter !== null && !lead) setFilter(p.department ?? "");
                  setQuery("");
                  back();
                },
              )
            }
          >
            {existing ? gt`保存设置` : lead ? gt`添加主管` : gt`添加员工`}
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
          <label htmlFor="staffName" className={s.field}>{gt`员工名称`}</label>
          <Input
            id="staffName"
            value={p.name}
            maxLength={48}
            onChange={(e) => setPerson({ ...p, name: e.target.value })}
            placeholder={gt`输入员工名称`}
          />
        </div>
        <div>
          <label htmlFor="jobTitle" className={s.field}>{gt`岗位`}</label>
          <Input
            nativeInput
            id="jobTitle"
            list="jobNames"
            value={p.role}
            maxLength={48}
            onChange={(e) => setPerson({ ...p, role: e.target.value })}
            placeholder={gt`选择或输入岗位`}
          />
          <datalist id="jobNames">
            {[...new Set(data.profiles.map((a) => a.role))].map((role) => (
              <option key={role} value={role} />
            ))}
          </datalist>
        </div>
      </div>
      {!lead && (
        <div className={s.formField}>
          <label htmlFor="department" className={s.field}>{gt`部门`}</label>
          <Select
            value={p.department ?? ""}
            onValueChange={(value) => setPerson({ ...p, department: value || null })}
          >
            <SelectTrigger className="w-full" id="department" aria-label={gt`部门`}>
              <SelectValue>{p.department || gt`未分配`}</SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              <SelectItem value="">{gt`未分配`}</SelectItem>
              {data.departments.map((d) => (
                <SelectItem key={d} value={d}>
                  {d}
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
              >{gt`跟随主管默认设置`}</InlineButton>
            ) : (
              <small className={s.sm}>{gt`跟随主管`}</small>
            ))}
        </div>
        <AgentModel
          value={p.model}
          inherit={data.rooms.find((r) => r.id === data.room)?.model ?? manager.model!}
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
              >{gt`恢复跟随主管`}</InlineButton>
            ) : (
              <span className={s.sm}>{gt`跟随当前群的主管`}</span>
            )}
          </div>
          <AgentModel
            value={p.workModel ?? null}
            inherit={data.rooms.find((r) => r.id === data.room)?.model ?? manager.model!}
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
          ? gt`这里设置主管的默认 Agent 和模型。群聊里可单独切换模型。`
          : gt`你改过的段落自动保护。直接 @ 员工使用日常模型，主管指派时使用工作模型。修改只影响新工作，已打开的会话保留。`}
      </div>
    </Modal>
  );
}
