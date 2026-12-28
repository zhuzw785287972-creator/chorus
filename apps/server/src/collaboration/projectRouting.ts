import type { CollaborationReply } from "@t3tools/contracts/collaboration";

type Project = { readonly projectId: string; readonly title: string };
type Destination = Project & { readonly room?: string; readonly request?: string };
export type ProjectRouting = {
  readonly text: string;
  readonly quoteRoom?: string | undefined;
  readonly projects: readonly Project[];
  readonly rooms: readonly (Project & { readonly room: string })[];
};

const normalize = (value: string) => value.normalize("NFKC").trim().toLowerCase();

function mentions(text: string, label: string) {
  const key = normalize(label);
  if (!key) return false;
  // 中文可直接紧邻仓库名，西文标识不能拆成子串，如 distribution-v2。
  for (let i = text.indexOf(key); i !== -1; i = text.indexOf(key, i + 1)) {
    const end = i + key.length;
    if (/^\w/.test(key) && /[\w.-]/.test(text.charAt(i - 1))) continue;
    if (
      /\w$/.test(key) &&
      (/[\w-]/.test(text.charAt(end)) || /^\.\w/.test(text.slice(end, end + 2)))
    )
      continue;
    return true;
  }
  return false;
}

// 仅处理显式地址。普通提及、跨项目、引用、歧义和已有多个话题仍由助理判断。
export function explicitProjectRoute(routing: ProjectRouting, previousReply?: string) {
  const { projects, rooms, quoteRoom } = routing;
  const text = normalize(routing.text);
  if (
    quoteRoom ||
    /[?？吗]|跨项目|暂缓|暂停|先别|等我|取消|[不别勿禁止].{0,6}(?:转|派|调度|交给|发送|执行|安排)|讨论|只聊|举例|什么|怎样|怎么|是否|能否|如何|可否|假如|如果/.test(
      text,
    )
  )
    return;
  const named = projects.filter((p) => mentions(text, p.title) || mentions(text, p.projectId));
  if (/^请在刚才的会话继续[,。\s]/.test(text)) {
    const [last] = rooms;
    if (
      last &&
      rooms.length === 1 &&
      last.room === previousReply &&
      !named.length &&
      !text.includes("项目")
    )
      return { projectId: last.projectId, room: last.room };
    return;
  }
  const [project] = named;
  if (!project || named.length !== 1 || rooms.some((r) => r.projectId === project.projectId))
    return;
  const match =
    /^请在\s*([^\n,。]{1,80}?)\s*项目(?:中|里)?\s*(?:做|核对|检查|排查|执行|处理|实现|修改|分析|安排)/.exec(
      text,
    );
  if (
    match &&
    normalize(match[1]!) === normalize(project.title) &&
    !/项目(?!浏览权限|访问权限)/.test(text.slice(match[0].length))
  )
    return { projectId: project.projectId };
}

// 普通年份、金额不能当工单号。新主题只复用同名会话或同一明确编号。
function tickets(title: string) {
  return Array.from(
    normalize(title).matchAll(/(?:#|禅道|工单|需求|bug)\s*#?(\d+)\b/g),
    (m) => m[1]!,
  );
}

export function resolveProjectRoute(
  { projects, rooms, quoteRoom, text: raw }: ProjectRouting,
  route: NonNullable<(typeof CollaborationReply.Type)["projectRoute"]>,
): Destination | { error: string } {
  const { projectId, room } = route;
  const text = normalize(raw);
  const clarify = { error: "请明确要处理的项目，或引用对应的项目消息继续。" };
  const clarifyRoom = { error: "请引用要继续的项目会话消息，或说明要新建的会话主题。" };
  if (!projects.some((p) => p.projectId === projectId)) return clarify;
  const named = projects.filter((p) => mentions(text, p.title) || mentions(text, p.projectId));
  if (named.some((p) => p.projectId !== projectId)) return clarify;
  const linked = rooms.filter((r) => r.projectId === projectId);
  if (quoteRoom !== undefined) {
    if (room && room !== quoteRoom) return clarifyRoom;
    return linked.find((r) => r.room === quoteRoom) ?? clarifyRoom;
  }

  const candidates = named.length ? linked : rooms;
  const topic = !room && route.title ? normalize(route.title) : undefined;
  const numbers = topic ? tickets(topic) : [];
  const explicit = candidates.filter((r) => {
    if (topic && normalize(r.title) !== topic) {
      return tickets(r.title).some((n) => numbers.includes(n) && mentions(text, n));
    }
    return mentions(text, r.title) || tickets(r.title).some((n) => mentions(text, n));
  });
  if (explicit.length > 1) return clarifyRoom;
  const match = explicit[0];
  if (match) {
    if (match.projectId !== projectId || (room && room !== match.room)) return clarifyRoom;
    return match;
  }
  if (room) {
    if (
      candidates.length !== 1 ||
      candidates[0]?.room !== room ||
      candidates[0].projectId !== projectId
    )
      return clarifyRoom;
    return candidates[0];
  }
  if (!named.length) return clarify;
  if (!route.title && linked.length) return linked.length === 1 ? linked[0]! : clarifyRoom;
  const title = Array.from((route.title ?? raw).replace(/\s+/g, " ").trim())
    .slice(0, 48)
    .join("");
  const same = linked.filter((r) => normalize(r.title) === normalize(title));
  if (same.length > 1) return clarifyRoom;
  return same[0] ?? { projectId, title };
}

// 一次请求涉及多个项目时，每个目的地都必须在本条原文中得到唯一确认。
// 不接受改写的分项指令，也不把某个项目独有的要求附加到其他项目。
export function resolveProjectRoutes(
  routing: ProjectRouting,
  routes: NonNullable<(typeof CollaborationReply.Type)["projectRoutes"]>,
): readonly Destination[] | { error: string } {
  const ambiguous = { error: "请明确列出每个项目及其要求，或分别引用对应的项目会话。" };
  if (!routes.length) return ambiguous;
  if (routes.length === 1) {
    const single = resolveProjectRoute(routing, routes[0]!);
    return "error" in single ? single : [single];
  }
  if (routing.quoteRoom) return ambiguous;
  const raw = normalize(routing.text);
  const named = routing.projects.filter(
    (p) => mentions(raw, p.title) || mentions(raw, p.projectId),
  );
  const ids = new Set(routes.map((r) => r.projectId));
  if (
    ids.size !== routes.length ||
    named.length !== routes.length ||
    named.some((p) => !ids.has(p.projectId))
  )
    return ambiguous;
  if (
    named.some((p) =>
      named.some(
        (other) => other.projectId !== p.projectId && normalize(other.title) === normalize(p.title),
      ),
    )
  )
    return ambiguous;
  const split = routes.some((r) => r.request !== undefined);
  const destinations: Destination[] = [];
  for (const route of routes) {
    const request = route.request?.trim();
    if (split && (!request || !routing.text.includes(request))) return ambiguous;
    if (
      request &&
      named.some(
        (p) =>
          p.projectId !== route.projectId &&
          (mentions(normalize(request), p.title) || mentions(normalize(request), p.projectId)),
      )
    )
      return ambiguous;
    const target = resolveProjectRoute(
      {
        text: request ?? routing.text,
        projects: named.filter((p) => p.projectId === route.projectId),
        rooms: routing.rooms.filter((r) => r.projectId === route.projectId),
      },
      route,
    );
    if ("error" in target) return target;
    destinations.push(request ? { ...target, request } : target);
  }
  return destinations;
}
