import { defaultFace } from "@t3tools/client-runtime/collaboration-chat";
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
import { Camera, Check, CircleUserRound, Tag, Pencil, Plus, Search, X } from "lucide-react";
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

import chorusIcon from "../../../../../assets/chorus/icon.png";
import penguin from "./avatars/penguin.svg";
import crab from "./avatars/crab.svg";
import cat from "./avatars/cat.svg";
import fox from "./avatars/fox.svg";
import owl from "./avatars/owl.svg";
import bear from "./avatars/bear.svg";
import rabbit from "./avatars/rabbit.svg";
import raccoon from "./avatars/raccoon.svg";

const faces = [chorusIcon, penguin, crab, cat, fox, owl, bear, rabbit, raccoon];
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
  const src = person?.avatarImage ?? (index ? (faces[index - 1] ?? bear) : null);
  const avatar = (
    <span aria-hidden="true" className={s.av} style={{ width: size, height: size }}>
      {src ? (
        <img
          src={src}
          alt=""
          draggable={false}
          className={
            src === chorusIcon ? "size-full scale-120 object-cover" : "size-full object-cover"
          }
        />
      ) : (
        <CircleUserRound size={Math.round(size * 0.8)} strokeWidth={1.7} />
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
  size = "default",
  error,
}: {
  title: string;
  children: ReactNode;
  foot?: ReactNode;
  close: () => void;
  size?: "default" | "wide" | "report";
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
        className={
          size === "report"
            ? "max-w-[min(44rem,calc(28vw+16rem))] overflow-hidden"
            : size === "wide"
              ? "max-w-[962px] overflow-hidden"
              : "max-w-[530px] overflow-hidden"
        }
      >
        <div className={s.collaborationWorkspace + " " + s.dialogBody}>
          <div className={s.surface + (size === "wide" ? " " + s.directory : "")}>
            <div className={s.head + " " + s.spread}>
              <DialogTitle>{title}</DialogTitle>
              <Button variant="ghost-muted" size="icon-sm" aria-label={gt`Close`} onClick={close}>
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
        placeholder={gt`Select or enter a role`}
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
  const roleLabel = (person: Profile) =>
    person.lead && person.role === "助理" ? gt`Assistant` : person.role;
  const local = useAtomValue(localEnvironmentIdAtom);
  const preview =
    local && local === environmentId ? window.desktopBridge?.previewOrcaDirectory : undefined;
  const [source, setSource] = useState<OrcaDirectory | null>(null);
  const [view, setView] = useState(initial);
  const [filter, setFilter] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [showTags, setShowTags] = useState(false);
  const [discard, setDiscard] = useState<(() => void) | null>(null);
  const [dept, setDept] = useState("");
  const [previous, setPrevious] = useState<string | null>(null);
  const [person, setPerson] = useState<Profile | null>(
    typeof initial === "object" ? initial : null,
  );
  const current = data.rooms.find((r) => r.id === data.room);
  const [enabled, setEnabled] = useState(data.enabled);
  const [memberScope, setMemberScope] = useState<Scope | null>(null);
  const [busy, setBusy] = useState(false);
  const avatarInput = useRef<HTMLInputElement>(null);
  const [avatarError, setAvatarError] = useState("");
  const manager =
    data.profiles.find((p) => p.id === current?.manager) ??
    data.profiles.find((p) => p.id === supervisorId)!;
  const change = (v: View) => {
    clear();
    setAvatarError("");
    setView(v);
  };
  const edit = (p: Profile) => {
    setPerson(p);
    change(p);
  };
  const directory = initial === "directory";
  const back = () => {
    if (!directory) return close();
    setPerson(null);
    change("directory");
  };
  const apply = async (action: CollaborationCommand, onDone: () => void) => {
    if (busy) return;
    setBusy(true);
    if (await send(action)) onDone();
    setBusy(false);
  };
  const cancel = <Button variant="outline" size="sm" onClick={back}>{gt`Cancel`}</Button>;
  if (view === "owner")
    return (
      <Modal
        title={gt`Profile`}
        close={close}
        foot={
          <Button size="sm" onClick={() => change("company")}>{gt`Delegation permissions`}</Button>
        }
      >
        <div className={s.row}>
          <Avatar size={44} />
          <b>{gt`Me`}</b>
        </div>
      </Modal>
    );
  if (view === "company")
    return (
      <Modal
        key="settings"
        title={gt`Delegation permissions`}
        close={close}
        error={error}
        foot={
          <>
            {cancel}
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void apply({ kind: "grant", manager: manager.id, enabled }, close)}
            >{gt`Save`}</Button>
          </>
        }
      >
        <div className={s.row}>
          <Avatar person={manager} />
          <div>
            <strong>{manager.name}</strong>
            <div className={s.sm}>
              {gt`Assistant`} · {agentName(manager.model!)} · {modelName(manager.model!)}
            </div>
          </div>
        </div>
        <hr className={s.line} />
        <label className={s.choose}>
          <Checkbox checked={enabled} onCheckedChange={setEnabled} />
          {gt`Allow this assistant to create, reuse, and invite Agents automatically`}
        </label>
        <div
          className={s.info}
        >{gt`The assistant can assign Agents across tags and update unprotected role instructions. Invitations apply only to the current chat. Revoking access stops new assignments and keeps past messages. Development requires separate approval.`}</div>
      </Modal>
    );
  if (view === "members") {
    const workers = data.profiles.filter((p) => !p.lead);
    return (
      <Modal title={gt`Chat members and access`} close={close} error={error}>
        <p
          className={s.sm}
        >{gt`Agents receive only the content you allow. The assistant can narrow access further for each assignment.`}</p>
        {workers.map((p) => {
          const bound = data.scopes.find((x) => x.person === p.id);
          return (
            <div key={p.id} className="flex items-center gap-3 py-1">
              <Avatar person={p} />
              <div className="min-w-0 flex-1">
                <strong className="block truncate">{p.name}</strong>
                <span className={s.sm}>
                  {!bound
                    ? roleLabel(p)
                    : bound.access === "project"
                      ? gt`Read-only project access`
                      : bound.access === "brief"
                        ? gt`Instructions only`
                        : gt`Selected files`}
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
                >{gt({ context: "Access to shared materials" })`Content access`}</Button>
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
                  {gt({ context: "Invite an Agent" })`Invite`}
                </Button>
              )}
            </div>
          );
        })}
        {!workers.length && (
          <div className={s.sm}>{gt`No Agents available to invite. Add one in Manage Agents.`}</div>
        )}
      </Modal>
    );
  }
  if (view === "scope" && memberScope) {
    const member = data.profiles.find((a) => a.id === memberScope.person);
    const backToMembers = () => change("members");
    const levels = {
      brief: gt`Instructions only, no project files`,
      selected: gt`Selected files`,
      project: gt`Read-only project access`,
    };
    return (
      <Modal
        title={gt({ context: "Access to shared materials" })`Content access`}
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
            >{gt`Remove from chat`}</Button>
            <Button size="sm" variant="outline" onClick={backToMembers}>{gt`Cancel`}</Button>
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
            >{gt`Save permissions`}</Button>
          </>
        }
      >
        <div className={s.row}>
          <Avatar person={member} />
          <strong>{member?.name}</strong>
        </div>
        {current?.global ? (
          <p className={s.sm}>{gt`Project files aren’t available in global chats.`}</p>
        ) : (
          <div className={s.formField}>
            <label className={s.field} htmlFor="memberFiles">{gt`Code access for this chat`}</label>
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
            placeholder={gt`One project-relative path per line. Wildcards aren’t supported.`}
          />
        )}
        <label className={s.choose}>
          <Checkbox
            checked={memberScope.messages}
            onCheckedChange={(messages) => setMemberScope({ ...memberScope, messages })}
          />
          {gt`Allow forwarding selected messages and their file attachments`}
        </label>
        <label className={s.choose}>
          <Checkbox
            checked={memberScope.images}
            onCheckedChange={(images) => setMemberScope({ ...memberScope, images })}
          />
          {gt`Allow forwarding selected images`}
        </label>
        <p
          className={s.sm}
        >{gt`You can’t recall content already sent. Saving starts a new work session and keeps the original conversation.`}</p>
      </Modal>
    );
  }
  if (directory && source && preview) {
    const leave = () => {
      if (!busy) {
        clear();
        setSource(null);
      }
    };
    return (
      <Modal
        key="import"
        title={gt`Import from Orca · Preview`}
        close={leave}
        size="wide"
        error={error}
      >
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
  if (view === "department" || view === "deleteDept") {
    const remove = view === "deleteDept";
    return (
      <Modal
        key={view}
        title={remove ? gt`Delete tag` : previous ? gt`Edit tag` : gt`New tag`}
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
              >{gt`Delete tag`}</Button>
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
              {remove ? gt`Confirm deletion` : gt`Save`}
            </Button>
          </>
        }
      >
        {remove ? (
          <p>{gt`Deleting “${{ name: previous ?? "" }}” will keep all Agents and other tags.`}</p>
        ) : (
          <div className={s.formField}>
            <label className={s.field} htmlFor="deptName">{gt`Tag name`}</label>
            <Input
              id="deptName"
              value={dept}
              maxLength={48}
              onChange={(e) => setDept(e.target.value)}
              placeholder={gt`e.g. Backend development`}
            />
          </div>
        )}
        <div
          className={s.info}
        >{gt`Tags are for organization only. Changing them won’t affect Agent chats or permissions.`}</div>
      </Modal>
    );
  }
  const p =
      person ??
      (typeof view === "object" ? data.profiles.find((a) => a.id === view.id) : null) ??
      manager,
    lead = !!p.lead,
    existing = data.profiles.some((a) => a.id === p.id);
  const uploadAvatar = async (file: File) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setAvatarError(gt`Choose a JPG, PNG, or WebP image.`);
      return;
    }
    if (file.size > MAX_COMPRESSIBLE_SOURCE_BYTES) {
      setAvatarError(gt`This image is too large. Choose one that’s 50 MB or smaller.`);
      return;
    }
    setAvatarError("");
    setBusy(true);
    try {
      const avatarImage = await readAvatar(file);
      setPerson({ ...p, avatarImage });
    } catch {
      setAvatarError(gt`Couldn’t read this image. Try another one.`);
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
      <Modal
        title={gt`SOUL version history`}
        close={() => change(data.profiles.find((item) => item.id === p.id) ?? p)}
        error={error}
      >
        <p
          className={s.sm}
        >{gt`Each line is a separate section. Sections you edit are protected automatically. The assistant can only edit unprotected sections. Restoring a version creates a new one and keeps the history.`}</p>
        {versions.map((v, i) => (
          <section key={v.version} className="border-b pb-3 last:border-0">
            <div className={s.spread}>
              <strong>
                v{v.version} ·{" "}
                {v.author === "user"
                  ? gt`Me`
                  : (data.profiles.find((x) => x.id === v.author)?.name ?? gt`Former assistant`)}
              </strong>
              {i === 0 ? (
                <span className={s.sm}>{gt`Current version`}</span>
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
                >{gt`Restore this version`}</Button>
              )}
            </div>
            <div className={s.sm}>
              {new Date(v.at).toLocaleString()}
              {v.restored ? gt` · Restored from v${{ n: v.restored }}` : ""}
            </div>
            {v.blocks.map((b) => (
              <p key={b.id} className="mt-2 text-sm [overflow-wrap:anywhere]">
                {b.protected && (
                  <span className="mr-1 rounded bg-muted px-1 text-xs text-muted-foreground">{gt`Protected`}</span>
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
        title={gt`Delete Agent`}
        error={error}
        foot={
          <>
            {cancel}
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => void apply({ kind: "remove", id: p.id }, back)}
            >{gt`Confirm deletion`}</Button>
          </>
        }
      >
        {gt`Remove “${{ name: p.name }}” from the Agent list and all chats? Past messages will be kept.`}
      </Modal>
    );
  if (discard)
    return (
      <Modal
        title={gt`Discard unsaved changes?`}
        close={() => setDiscard(null)}
        foot={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDiscard(null)}
            >{gt`Keep editing`}</Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                setDiscard(null);
                discard();
              }}
            >{gt({ context: "Discard Agent profile edits" })`Discard changes`}</Button>
          </>
        }
      >{gt`You have unsaved changes to this Agent.`}</Modal>
    );
  const leave = (next: () => void) => {
    if (busy) return;
    if (person && (typeof view !== "object" || person !== view || !existing))
      setDiscard(() => next);
    else next();
  };
  const foot = (
    <>
      {existing && p.id !== supervisorId && initial === "directory" && (
        <Button
          data-left=""
          variant="destructive-outline"
          size="sm"
          onClick={() => {
            setPerson(p);
            change("deletePerson");
          }}
        >{gt`Delete Agent`}</Button>
      )}
      {directory && existing ? (
        <Button variant="outline" size="sm" onClick={() => leave(close)}>{gt`Cancel`}</Button>
      ) : (
        cancel
      )}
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
              if (directory) {
                setPerson(null);
                change(p);
              } else close();
            },
          )
        }
      >
        {existing ? gt`Save settings` : gt`Add Agent`}
      </Button>
    </>
  );
  const fields = (
    <>
      <div className={s.formField}>
        <div className="mb-3 flex items-center gap-3">
          <Avatar person={p} size={54} />
          {directory && (
            <div className="min-w-0 flex-1">
              <h2 className={s.cut}>{p.name || gt`New Agent`}</h2>
              <small className={s.cut}>
                {p.role && p.name !== p.role ? roleLabel(p) : agentName(p.model ?? manager.model!)}
              </small>
            </div>
          )}
          <div className="min-w-0">
            <input
              ref={avatarInput}
              type="file"
              hidden
              aria-label={gt`Choose an avatar image (JPG, PNG, or WebP)`}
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
                {p.avatarImage ? gt`Change avatar` : gt`Upload avatar`}
              </Button>
              {(p.avatarImage || p.avatar) && (
                <InlineButton
                  data-link=""
                  disabled={busy}
                  onClick={() => chooseFace(null)}
                >{gt`Restore default`}</InlineButton>
              )}
            </div>
            {!directory && (
              <div className="mt-1 text-xs text-muted-foreground">{gt`JPG, PNG, or WebP. Automatically center-cropped to a square.`}</div>
            )}
          </div>
        </div>
        {avatarError && (
          <div className={s.errorMessage} role="alert">
            {avatarError}
          </div>
        )}
        {directory && <div className={s.field}>{gt`Avatar`}</div>}
        <div className={s.faces}>
          {faces.map((src, i) => (
            <button
              key={src}
              className={
                s.plain +
                " " +
                s.face +
                (!p.avatarImage && defaultFace(p) === i + 1 ? " " + s.chosen : "")
              }
              aria-label={gt`Avatar ${{ number: i + 1 }}`}
              aria-pressed={!p.avatarImage && defaultFace(p) === i + 1}
              disabled={busy}
              onClick={() => chooseFace(i + 1)}
            >
              <Avatar face={i + 1} size={36} />
            </button>
          ))}
        </div>
      </div>
      <div className={s.staffFields}>
        <div>
          <label htmlFor="staffName" className={s.field}>{gt`Agent name`}</label>
          <Input
            id="staffName"
            value={p.name}
            maxLength={48}
            onChange={(e) => setPerson({ ...p, name: e.target.value })}
            placeholder={gt`Enter an Agent name`}
          />
        </div>
        <div>
          <label htmlFor="jobTitle" className={s.field}>{gt`Role`}</label>
          <RoleInput
            suggestions={data.profiles.filter((x) => !x.lead).map((x) => x.role)}
            value={p.role}
            onChange={(role) => setPerson({ ...p, role })}
          />
        </div>
      </div>
      {data.departments.length > 0 && (
        <div className={s.formField}>
          <label
            htmlFor="profileTags"
            className={s.field}
          >{gt`Tags (optional, select multiple)`}</label>
          <Select
            multiple
            value={[...tagsOf(p)]}
            onValueChange={(tags) => setPerson({ ...p, tags, department: tags[0] ?? null })}
          >
            <SelectTrigger className="w-full" id="profileTags" aria-label={gt`Tags`}>
              <SelectValue>{tagsOf(p).join("、") || gt`Untagged`}</SelectValue>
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
      <div className={s.modelFields}>
        <div className={s.formField}>
          <div className={s.spread}>
            <span className={s.field}>
              {lead ? gt`Agent / model` : gt`Direct chats · Agent / model`}
            </span>
            {!lead &&
              (p.model ? (
                <InlineButton
                  data-link=""
                  onClick={() => setPerson({ ...p, model: null })}
                >{gt`Use the assistant’s default settings`}</InlineButton>
              ) : (
                <small className={s.sm}>{gt`Follow assistant`}</small>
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
              <span className={s.field}>{gt`Work sessions · Agent / model`}</span>
              {p.workModel ? (
                <InlineButton
                  data-link=""
                  onClick={() => setPerson({ ...p, workModel: null })}
                >{gt`Reset to assistant settings`}</InlineButton>
              ) : (
                <span className={s.sm}>{gt`Follow the assistant in this chat`}</span>
              )}
            </div>
            <AgentModel
              value={p.workModel ?? null}
              inherit={current?.model ?? manager.model!}
              onChange={(workModel) => setPerson({ ...p, workModel })}
            />
          </div>
        )}
      </div>
      <div className={s.formField}>
        <div className={s.spread}>
          <label className={s.field} htmlFor="soul">{gt`SOUL · Role instructions`}</label>
          {existing && (
            <InlineButton
              data-link=""
              onClick={() => {
                setPerson(p);
                change("history");
              }}
            >
              {gt`Version history`} · v{p.ruleVersion}
            </InlineButton>
          )}
        </div>
        <Textarea
          id="soul"
          rows={4}
          value={p.soul}
          maxLength={12000}
          onChange={(e) => setPerson({ ...p, soul: e.target.value })}
          placeholder={gt`Describe the role and its responsibilities`}
        />
      </div>
      <div className={s.sm}>
        {lead
          ? gt`Changing the role won’t affect assistant status or delegation permissions. You can change the model for each chat.`
          : gt`Sections you edit are protected automatically. Direct mentions use the chat model. Assignments from the assistant use the work model. Changes apply to new work only. Open sessions are preserved.`}
      </div>
    </>
  );
  if (!directory)
    return (
      <Modal
        key={p.id}
        title={lead ? gt`Assistant settings` : existing ? gt`Edit Agent` : gt`New Agent`}
        close={() => leave(close)}
        error={error}
        foot={foot}
      >
        {fields}
      </Modal>
    );
  const roleName = (p: Profile) =>
    p.lead && p.role !== "助理" ? gt`Assistant · ${{ role: p.role }}` : roleLabel(p);
  const match = (p: Profile) =>
    filter === null || (filter ? tagsOf(p).includes(filter) : !tagsOf(p).length);
  const rows = data.profiles.filter(
    (p) =>
      match(p) &&
      [p.name, roleName(p)].some((v) => v.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const editDept = (name: string | null) => {
    setPrevious(name);
    setDept(name ?? "");
    change("department");
  };

  const group = (tag: string | null, label: string, count: number) => (
    <button
      type="button"
      key={tag === null ? "all" : "tag-" + tag}
      className={s.plain + " " + s.deptItem + (filter === tag ? " " + s.chosen : "")}
      aria-pressed={filter === tag}
      onClick={() => {
        setFilter(tag);
        setQuery("");
      }}
    >
      <span className={s.fill + " " + s.cut}>{label}</span>
      <small>{count}</small>
    </button>
  );
  return (
    <Modal
      title={gt`Manage Agents`}
      size="wide"
      close={() => leave(close)}
      error={error}
      foot={foot}
    >
      <div className={s.directoryBody}>
        <div className={s.deptPane}>
          <div className={s.query}>
            <Search size={16} />
            <Input
              nativeInput
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={gt`Search Agents or roles`}
            />
          </div>

          <div className={s.spread}>
            <Button
              variant="ghost-muted"
              size="sm"
              aria-label={gt`Filter and manage tags`}
              aria-expanded={showTags}
              onClick={() => setShowTags(!showTags)}
            >
              <Tag />
              <span className="max-w-20 truncate">
                {filter === null ? gt`Tags` : filter || gt`Untagged`}
              </span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                leave(() =>
                  edit({
                    id: randomUUID(),
                    name: "",
                    role: "",
                    tags: filter ? [filter] : [],
                    avatar: null,
                    model: null,
                    soul: "",
                  }),
                )
              }
            >
              <Plus />
              {gt`New Agent`}
            </Button>
          </div>
          {showTags && (
            <div className={s.deptList}>
              {group(null, gt`All Agents`, data.profiles.length)}
              {data.departments.map((d) =>
                group(d, d, data.profiles.filter((item) => tagsOf(item).includes(d)).length),
              )}
              {group("", gt`Untagged`, data.profiles.filter((item) => !tagsOf(item).length).length)}
              <div className={s.spread}>
                <InlineButton data-link="" onClick={() => leave(() => editDept(null))}>
                  <Plus size={14} />
                  {gt`New tag`}
                </InlineButton>
                {filter && (
                  <InlineButton data-link="" onClick={() => leave(() => editDept(filter))}>
                    <Pencil size={14} />
                    {gt`Edit tag`}
                  </InlineButton>
                )}
              </div>
            </div>
          )}
          <div className={s.staffRows}>
            {rows.map((item) => (
              <button
                key={item.id}
                aria-label={gt`Edit ${{ name: item.name }}`}
                className={s.plain + " " + s.staffItem + (item.id === p.id ? " " + s.chosen : "")}
                aria-pressed={item.id === p.id}
                onClick={() => {
                  if (item.id !== p.id) leave(() => edit(item));
                }}
              >
                <Avatar person={item} size={32} />
                <span className={s.fill}>
                  <strong className={s.cut}>{item.name}</strong>
                  <small className={s.cut}>
                    {agentName(item.model ?? manager.model!)}
                    {item.name !== roleName(item) && (
                      <>
                        {" "}
                        · <span>{roleName(item)}</span>
                      </>
                    )}
                  </small>
                </span>
              </button>
            ))}
            {!rows.length && (
              <div className={s.sm + " px-2 py-4"}>
                {query ? gt`No matching Agents` : gt`No Agents yet`}
              </div>
            )}
          </div>
          {preview && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                leave(async () => {
                  clear();
                  setBusy(true);
                  try {
                    setSource(await preview());
                  } catch {
                    setSource({
                      profiles: [],
                      error: gt`Couldn’t read local Orca Agent profiles. Your settings haven’t changed.`,
                    });
                  }
                  setBusy(false);
                })
              }
            >{gt`Import from Orca`}</Button>
          )}
        </div>
        <section key={p.id} className={s.staffPane}>
          {fields}
        </section>
      </div>
    </Modal>
  );
}
