import { useNavigation, usePreventRemove } from "@react-navigation/native";
import { defaultFace } from "@t3tools/client-runtime/collaboration-chat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  supervisorId,
  type CollaborationState,
  type Profile,
  type Scope,
} from "@t3tools/contracts/collaboration";
import { randomUUID } from "expo-crypto";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRow } from "../../components/ui/ListRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { removeTemporaryCapture } from "../../lib/composerImages";
import { useEnvironmentServerConfig } from "../../state/entities";
import { ChatModelSheet, chatModels, type ChatModelHistory } from "./ChatModel";
import { ChatSheet, Face } from "./ChatUI";
import type { Apply, Conversation, Params } from "./chatTypes";

type EditorProps = { disabled: boolean; send: Apply };

async function pickAvatar() {
  const { launchImageLibraryAsync } = await import("expo-image-picker");
  const selection = await launchImageLibraryAsync({ mediaTypes: ["images"] });
  const file = selection.assets?.[0];
  if (!file) return;
  if ((file.fileSize ?? 0) > 50 * 1024 * 1024 || !file.width || !file.height)
    throw new Error("Invalid avatar");
  const { ImageManipulator, SaveFormat } = await import("expo-image-manipulator");
  const edge = Math.min(file.width, file.height);
  const context = ImageManipulator.manipulate(file.uri);
  try {
    const result = await context
      .crop({
        originX: Math.floor((file.width - edge) / 2),
        originY: Math.floor((file.height - edge) / 2),
        width: edge,
        height: edge,
      })
      .resize({ width: 96, height: 96 })
      .renderAsync();
    try {
      const image = await result.saveAsync({ format: SaveFormat.PNG, base64: true });
      await removeTemporaryCapture(image.uri);
      if (!image.base64 || image.base64.length + 22 > 54000) throw new Error("Invalid avatar");
      return "data:image/png;base64," + image.base64;
    } finally {
      result.release();
    }
  } finally {
    context.release();
  }
}

export function AgentProfile({
  environmentId,
  data,
  profile,
  disabled,
  send,
  saved,
  open,
}: EditorProps & {
  environmentId: EnvironmentId;
  data: CollaborationState;
  profile: Profile | undefined;
  saved: () => void;
  open: (params: Params) => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const config = useEnvironmentServerConfig(environmentId);
  const [base] = useState<Profile>(
    () => profile ?? { id: randomUUID(), name: "", role: "", soul: "", model: null },
  );
  const [changes, setChanges] = useState<Partial<Profile>>({});
  const update = (next: Partial<Profile>) => setChanges((prev) => ({ ...prev, ...next }));
  const [picking, setPicking] = useState(false);
  const [sheet, setSheet] = useState<"model" | "workModel" | "history" | null>(null);
  const [history] = useState<ChatModelHistory>(() => new Map());
  const [preview, setPreview] = useState<number>();
  const done = useRef(false);
  const busy = disabled || picking;
  const p = { ...base, ...changes };
  const tags = p.tags ?? (p.department ? [p.department] : []);
  const lead = p.id === supervisorId;
  const manager = data.profiles.find((x) => x.id === supervisorId);
  const inherit = lead ? null : (manager?.model ?? null);
  const close = () => setSheet(null);
  usePreventRemove(!data.needsSetup && Object.keys(changes).length > 0, ({ data: leave }) => {
    if (done.current) return navigation.dispatch(leave.action);
    void Dialog.confirm({
      title: gt`Discard changes?`,
      confirmText: gt`Discard`,
      destructive: true,
      onConfirm: () => navigation.dispatch(leave.action),
    });
  });
  const finish = () => {
    done.current = true;
    saved();
  };
  const save = async () => {
    const name = p.name.trim();
    if (data.needsSetup) {
      if (await send({ kind: "setup", supervisor: name })) finish();
      return;
    }
    // 仅覆盖本机动过的档案字段。规则始终用打开时的版本做并发校验。
    const next = {
      ...(profile ?? base),
      ...changes,
      ...(base.ruleVersion === undefined ? {} : { ruleVersion: base.ruleVersion }),
    };
    if (
      await send({
        kind: "save",
        profile: {
          ...next,
          name: next.name.trim(),
          role: next.role.trim(),
          soul: next.soul.trim(),
        },
      })
    )
      finish();
  };
  const upload = async () => {
    setPicking(true);
    try {
      const avatarImage = await pickAvatar();
      if (avatarImage) update({ avatarImage });
    } catch {
      Dialog.alert(gt`Could not load photo`, gt`Choose another image up to 50 MB.`);
    } finally {
      setPicking(false);
    }
  };
  const version = p.ruleVersion;
  const versions = data.rules.filter((v) => v.person === p.id);
  const labels = {
    model: lead ? gt`Default model` : gt`Chat model`,
    workModel: gt`Work session model`,
  };
  const editing = sheet === "model" || sheet === "workModel" ? sheet : null;
  const modelRow = (key: keyof typeof labels) => {
    const value = p[key] ?? inherit;
    const option = chatModels(gt, config, value, null).active;
    const label = option
      ? [option.providerLabel, option.shortName || option.label].join(" · ")
      : value?.model;
    return (
      <ListRow
        label={labels[key]}
        description={p[key] ? label : gt`Follow assistant default`}
        disabled={busy}
        onPress={() => setSheet(key)}
      />
    );
  };
  return (
    <>
      {!data.needsSetup && (
        <ListSection title={gt`Avatar`}>
          <View className="gap-2 p-3">
            <View className="flex-row flex-wrap items-center gap-3">
              <Face person={p} size={48} />
              <Button
                size="compact"
                label={gt`Upload photo`}
                loading={picking}
                disabled={busy}
                onPress={() => void upload()}
              />
              {p.avatarImage || p.avatar ? (
                <Button
                  size="compact"
                  tone="text"
                  label={gt`Reset`}
                  onPress={() => update({ avatarImage: null, avatar: null })}
                  disabled={busy}
                />
              ) : null}
            </View>
            <View className="flex-row flex-wrap gap-y-1">
              {Array.from({ length: 9 }, (_, i) => i + 1).map((avatar) => {
                const selected = !p.avatarImage && defaultFace(p) === avatar;
                return (
                  <Pressable
                    key={avatar}
                    accessibilityLabel={gt`Avatar ${{ avatar }}`}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    disabled={busy}
                    onPress={() => update({ avatar, avatarImage: null })}
                    className={
                      selected
                        ? "size-[48px] items-center justify-center rounded-full border-2 border-primary"
                        : "size-[48px] items-center justify-center rounded-full"
                    }
                  >
                    <Face person={{ ...p, avatar, avatarImage: null }} size={34} />
                  </Pressable>
                );
              })}
            </View>
          </View>
        </ListSection>
      )}
      {data.needsSetup ? (
        <View className="items-center gap-5 pt-10 pb-2">
          <Face logo size={68} />
          <Text
            textRole="title"
            className="text-center font-t3-bold"
          >{gt`Name your assistant`}</Text>
        </View>
      ) : null}
      <ListSection title={data.needsSetup ? undefined : gt`Name`}>
        <AppTextInput
          accessibilityLabel={gt`Name`}
          value={p.name}
          className="min-h-[50px] rounded-none border-0 bg-transparent"
          onChangeText={(name) => update({ name })}
          maxLength={48}
          placeholder={gt`Name`}
          editable={!busy}
        />
      </ListSection>
      {!data.needsSetup && (
        <>
          <ListSection title={gt`Role`}>
            <AppTextInput
              accessibilityLabel={gt`Role`}
              value={p.role}
              onChangeText={(role) => update({ role })}
              className="min-h-[50px] rounded-none border-0 bg-transparent"
              maxLength={48}
              placeholder={gt`Role`}
              editable={!busy}
            />
          </ListSection>
          <ListSection title={gt`Tags`} separated>
            {data.departments.map((tag) => (
              <ListToggleRow
                key={tag}
                label={tag}
                disabled={busy}
                value={tags.includes(tag)}
                onValueChange={(checked) => {
                  const next = checked ? [...tags, tag] : tags.filter((x) => x !== tag);
                  update({ tags: next, department: next[0] ?? null });
                }}
              />
            ))}
            <ListRow icon="tag" label={gt`Manage tags`} onPress={() => open({ panel: "tags" })} />
          </ListSection>
          <ListSection title={gt`Provider & model`} separated>
            {modelRow("model")}
            {!lead && modelRow("workModel")}
          </ListSection>
          <ListSection title={gt`SOUL · Instructions`} separated>
            <AppTextInput
              accessibilityLabel="SOUL"
              multiline
              scrollEnabled={false}
              textAlignVertical="top"
              value={p.soul}
              onChangeText={(soul) => update({ soul })}
              maxLength={12000}
              className="min-h-48 rounded-none border-0 bg-transparent"
              editable={!busy}
            />
            {version !== undefined && (
              <ListRow
                label={gt`Version history`}
                detail={"v" + version}
                onPress={() => {
                  setPreview(version);
                  setSheet("history");
                }}
              />
            )}
          </ListSection>
        </>
      )}
      <Button
        fullWidth
        tone="primary"
        label={data.needsSetup ? gt`Get started` : profile ? gt`Save` : gt`Add agent`}
        disabled={
          busy ||
          !p.name.trim() ||
          p.name.includes("@") ||
          (!data.needsSetup && (!p.role.trim() || !p.soul.trim() || (lead && !p.model)))
        }
        onPress={() => void save()}
      />
      {profile && !lead && (
        <Button
          fullWidth
          tone="danger"
          label={gt`Delete agent`}
          disabled={busy}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Delete agent?`,
              message: gt`This will remove ${{ name: p.name }} from all chats.`,
              confirmText: gt`Delete`,
              destructive: true,
              onConfirm: async () => {
                if (await send({ kind: "remove", id: p.id })) finish();
              },
            })
          }
        />
      )}
      {editing && (
        <ChatModelSheet
          environmentId={environmentId}
          roomId={editing}
          required={lead}
          title={labels[editing]}
          history={history}
          config={config}
          catalog={chatModels(gt, config, p[editing] ?? inherit, null)}
          value={p[editing] ?? null}
          inherit={inherit}
          close={close}
          busy={busy}
          commit={async (value) => {
            update({ [editing]: value });
            return true;
          }}
        />
      )}
      {sheet === "history" && version !== undefined && (
        <ChatSheet title={gt`Version history`} close={close}>
          {versions.map((v) => (
            <View key={v.version} className="gap-2 pb-3">
              <ListRow
                label={
                  "v" +
                  v.version +
                  " · " +
                  (v.author === "user"
                    ? gt`Me`
                    : (data.profiles.find((a) => a.id === v.author)?.name ?? gt`Assistant`))
                }
                description={new Date(v.at).toLocaleString()}
                detail={v.version === profile?.ruleVersion ? gt`Current` : undefined}
                onPress={() => setPreview(v.version)}
              />
              {preview === v.version && (
                <>
                  <Text selectable className="px-2 leading-6">
                    {v.blocks.map((b) => b.text).join("\n")}
                  </Text>
                  {v.version !== profile?.ruleVersion && (
                    <Button
                      label={gt`Restore this version`}
                      disabled={busy}
                      onPress={() =>
                        void Dialog.confirm({
                          title: gt`Restore this version?`,
                          message: gt`A new version will be saved. Unsaved edits will be discarded.`,
                          confirmText: gt`Restore`,
                          onConfirm: async () => {
                            if (
                              await send({
                                kind: "restore",
                                person: p.id,
                                base: version,
                                version: v.version,
                              })
                            )
                              finish();
                          },
                        })
                      }
                    />
                  )}
                </>
              )}
            </View>
          ))}
        </ChatSheet>
      )}
    </>
  );
}

export function AgentScope({
  room,
  person,
  data,
  disabled,
  send,
}: EditorProps & {
  room: Conversation;
  person: Profile;
  data: CollaborationState;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const [draft, setDraft] = useState<Scope | undefined>(() =>
    data.scopes.find((s) => s.person === person.id),
  );
  if (!draft || data.room !== room.id || !data.scopes.some((s) => s.person === person.id))
    return <Text>{gt`This agent is no longer available.`}</Text>;
  const levels = {
    brief: gt`Instructions only`,
    selected: gt`Selected files`,
    project: gt`Read-only project`,
  };
  const files = draft.files.map((f) => f.trim()).filter(Boolean);
  const save = async () => {
    if (await send({ kind: "scope", room: room.id, scope: { ...draft, files } }))
      navigation.goBack();
  };
  return (
    <>
      <ListSection title={person.name} separated>
        {(room.global ? (["brief"] as const) : (["brief", "selected", "project"] as const)).map(
          (access) => (
            <ListChoiceRow
              key={access}
              label={levels[access]}
              selected={draft.access === access}
              disabled={disabled}
              onPress={() => setDraft({ ...draft, access })}
            />
          ),
        )}
      </ListSection>
      {!room.global && draft.access === "selected" && (
        <ListSection
          title={gt`Selected files`}
          footer={gt`Enter one project path per line. Wildcards are not supported.`}
        >
          <AppTextInput
            accessibilityLabel={gt`Selected files`}
            autoCorrect={false}
            autoCapitalize="none"
            multiline
            textAlignVertical="top"
            className="min-h-28 rounded-none border-0 bg-transparent"
            editable={!disabled}
            value={draft.files.join("\n")}
            onChangeText={(text) => setDraft({ ...draft, files: text.split("\n") })}
          />
        </ListSection>
      )}
      <ListSection
        title={gt`Sharing`}
        separated
        footer={gt`Changes apply to a new work session on the next assignment.`}
      >
        <ListToggleRow
          label={gt`Allow selected messages and files`}
          disabled={disabled}
          value={draft.messages}
          onValueChange={(messages) => setDraft({ ...draft, messages })}
        />
        <ListToggleRow
          label={gt`Allow selected images`}
          disabled={disabled}
          value={draft.images}
          onValueChange={(images) => setDraft({ ...draft, images })}
        />
      </ListSection>
      <Button
        fullWidth
        label={gt`Save`}
        tone="primary"
        disabled={disabled || (draft.access === "selected" && !files.length)}
        onPress={() => void save()}
      />
    </>
  );
}

export function AgentTags({ tags, disabled, send }: EditorProps & { tags: readonly string[] }) {
  const gt = useGT();
  const [previous, setPrevious] = useState<string | null>();
  const [name, setName] = useState("");
  const edit = (tag: string | null) => {
    setPrevious(tag);
    setName(tag ?? "");
  };
  const close = () => setPrevious(undefined);
  const save = async (value: string | null) => {
    if (previous !== undefined && (await send({ kind: "department", previous, name: value })))
      close();
  };
  return (
    <>
      <ListSection separated>
        <ListRow icon="plus" label={gt`Add tag`} disabled={disabled} onPress={() => edit(null)} />
        {tags.map((tag) => (
          <ListRow icon="tag" key={tag} label={tag} disabled={disabled} onPress={() => edit(tag)} />
        ))}
      </ListSection>
      {previous !== undefined && (
        <ChatSheet title={previous ? gt`Edit tag` : gt`Add tag`} close={close}>
          <View className="gap-3 pb-4">
            <AppTextInput
              accessibilityLabel={gt`Tag name`}
              placeholder={gt`Tag name`}
              style={{ minHeight: 50 }}
              maxLength={48}
              value={name}
              onChangeText={setName}
              editable={!disabled}
            />
            <Button
              label={gt`Save`}
              tone="primary"
              fullWidth
              disabled={disabled || !name.trim() || name.trim() === previous}
              onPress={() => void save(name.trim())}
            />
            {previous && (
              <Button
                label={gt`Delete tag`}
                tone="danger"
                fullWidth
                disabled={disabled}
                onPress={() =>
                  void Dialog.confirm({
                    title: gt`Delete tag?`,
                    message: gt`Agents will keep their other tags.`,
                    confirmText: gt`Delete`,
                    destructive: true,
                    onConfirm: () => void save(null),
                  })
                }
              />
            )}
          </View>
        </ChatSheet>
      )}
    </>
  );
}
