// bb-plugin-right-click — right-click menus across the BB interface.
//
// An app-wide overlay listens for contextmenu events and replaces the empty
// system menu ("Select All") with level-appropriate actions:
// - sidebar project group headers: project actions (new thread, new project,
//   rename, delete);
// - sidebar section headers: section actions (new thread in section, new
//   section, rename, delete) — deleting a section keeps its threads;
// - the sidebar's New-thread button and empty areas: creation actions;
// - an open thread's header: every thread action BB offers for the thread;
// - a chat message: copy the message text or a link to the thread.
// Thread rows in the sidebar keep BB's own menu; this plugin adds a
// "Duplicate thread" action to it through the thread-action slot.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { FormEvent } from "react";
import {
  definePluginApp,
  experimental_THREAD_ACTION_GROUPS,
  experimental_copyToClipboard,
  experimental_showErrorToast,
  experimental_useThreadActions,
  useBbNavigate,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type Sdk = ReturnType<typeof useSdk>;
type Host = Awaited<ReturnType<Sdk["hosts"]["list"]>>[number];
type ListedProject = Awaited<ReturnType<Sdk["projects"]["list"]>>[number];
type Navigate = ReturnType<typeof useBbNavigate>;

type MenuContext =
  | { kind: "project"; projectId: string }
  | { kind: "section"; sectionId: string | null; label: string }
  | { kind: "general" }
  | { kind: "settings" }
  | { kind: "thread"; threadId: string }
  | { kind: "message"; threadId: string | null; text: string };

interface MenuState {
  x: number;
  y: number;
  ctx: MenuContext;
}

type DialogState =
  | { kind: "create-project" }
  | { kind: "rename-project"; project: ListedProject }
  | { kind: "delete-project"; project: ListedProject }
  | { kind: "create-section" }
  | { kind: "rename-section"; sectionId: string; name: string }
  | { kind: "delete-section"; sectionId: string; name: string }
  | null;

type MenuEntry =
  | {
      icon: string;
      label: string;
      destructive?: boolean;
      disabled?: boolean;
      detail?: string;
      indent?: boolean;
      onSelect: () => void;
    }
  | "separator"
  | { kind: "label"; icon?: string; text: string };

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function MenuItem({
  icon,
  label,
  destructive = false,
  disabled = false,
  detail,
  indent = false,
  onSelect,
}: {
  icon: string;
  label: string;
  destructive?: boolean;
  disabled?: boolean;
  detail?: string;
  indent?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-50 disabled:hover:bg-transparent",
        indent && "pl-7",
        destructive
          ? "text-destructive hover:text-destructive focus-visible:text-destructive"
          : "text-popover-foreground",
      )}
      onClick={onSelect}
    >
      <Icon name={icon} className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {detail === undefined ? null : (
          <span className="block truncate text-xs text-muted-foreground">
            {detail}
          </span>
        )}
      </span>
    </button>
  );
}

function ContextMenuOverlay({
  menu,
  title,
  entries,
  onClose,
}: {
  menu: MenuState;
  title: string | null;
  entries: MenuEntry[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Place the menu at the click point, then nudge it by its measured size so
  // it never leaves the viewport.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const rect = el.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(menu.x, window.innerWidth - rect.width - 8),
    );
    const top = Math.max(
      8,
      Math.min(menu.y, window.innerHeight - rect.height - 8),
    );
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }, [menu]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("[data-project-menu-root]") !== null
      ) {
        return;
      }
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const onScroll = () => onClose();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      data-project-menu-root=""
      role="menu"
      aria-label="Действия"
      className="fixed z-50 max-h-[70vh] min-w-56 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
      style={{ left: menu.x, top: menu.y }}
    >
      {title === null ? null : (
        <div className="truncate px-2 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">
          {title}
        </div>
      )}
      {entries.map((entry, index) => {
        if (entry === "separator") {
          return <div key={index} className="mx-1 my-1 h-px bg-border" />;
        }
        if ("kind" in entry) {
          return (
            <div
              key={index}
              className="flex items-center gap-2 px-2 pb-0.5 pt-1.5 text-xs font-medium text-muted-foreground"
            >
              {entry.icon === undefined ? null : (
                <Icon name={entry.icon} className="size-3.5 shrink-0" />
              )}
              <span className="truncate">{entry.text}</span>
            </div>
          );
        }
        return (
          <MenuItem
            key={index}
            icon={entry.icon}
            label={entry.label}
            destructive={entry.destructive}
            disabled={entry.disabled}
            detail={entry.detail}
            indent={entry.indent}
            onSelect={entry.onSelect}
          />
        );
      })}
    </div>
  );
}

function CreateProjectDialog({
  open,
  onOpenChange,
  sdk,
  navigate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sdk: Sdk;
  navigate: Navigate;
}) {
  const [hosts, setHosts] = useState<Host[] | null>(null);
  const [hostId, setHostId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setHosts(null);
    setHostId(null);
    setName("");
    setPath("");
    setNameTouched(false);
    setPicking(false);
    setBusy(false);
    setError(null);
    let cancelled = false;
    sdk.hosts.list().then((list) => {
      if (cancelled) return;
      const active = list.filter((host) => host.lifecycle.phase === "active");
      setHosts(active);
      setHostId(active[0]?.id ?? null);
    }, (cause: unknown) => {
      if (!cancelled) setError(errorMessage(cause));
    });
    return () => {
      cancelled = true;
    };
  }, [open, sdk]);

  const pickFolder = async () => {
    if (hostId === null || picking) return;
    setPicking(true);
    setError(null);
    try {
      const result = await sdk.hosts.pickFolder({
        hostId,
        clientHostId: hostId,
      });
      if (result.path !== null) {
        setPath(result.path);
        if (!nameTouched) {
          const segment = result.path.split("/").filter(Boolean).pop() ?? "";
          if (segment !== "") setName(segment);
        }
      }
    } catch (cause) {
      setError(
        `Выбор папки недоступен: ${errorMessage(cause)}. Введите путь вручную.`,
      );
    } finally {
      setPicking(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedPath = path.trim();
    if (
      hostId === null ||
      trimmedName === "" ||
      trimmedPath === "" ||
      busy
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const project = await sdk.projects.create({
        name: trimmedName,
        source: { type: "local_path", hostId, path: trimmedPath },
      });
      onOpenChange(false);
      navigate.toCompose({ projectId: project.id, focusPrompt: true });
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Новый проект</DialogTitle>
          <DialogDescription>
            Проект привязывается к папке с репозиторием на выбранной машине.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="project-menu-name" className="text-sm font-medium">
              Название
            </label>
            <Input
              id="project-menu-name"
              autoFocus
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setNameTouched(true);
              }}
              placeholder="Мой проект"
            />
          </div>
          {hosts !== null && hosts.length > 1 ? (
            <div className="space-y-2">
              <label htmlFor="project-menu-host" className="text-sm font-medium">
                Машина
              </label>
              <select
                id="project-menu-host"
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={hostId ?? ""}
                onChange={(event) => setHostId(event.target.value)}
              >
                {hosts.map((host) => (
                  <option key={host.id} value={host.id}>
                    {host.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="space-y-2">
            <label htmlFor="project-menu-path" className="text-sm font-medium">
              Папка
            </label>
            <div className="flex items-center gap-2">
              <Input
                id="project-menu-path"
                value={path}
                onChange={(event) => setPath(event.target.value)}
                placeholder="/Users/you/code/repo"
                className="flex-1"
              />
              <Button
                type="button"
                variant="outline"
                disabled={hostId === null || picking}
                onClick={pickFolder}
              >
                <Icon name="FolderOpen" className="size-4" />
                {picking ? "Выбор…" : "Выбрать…"}
              </Button>
            </div>
          </div>
          {error === null ? null : (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="submit"
              disabled={
                busy ||
                hostId === null ||
                name.trim() === "" ||
                path.trim() === ""
              }
            >
              {busy ? "Создание…" : "Создать проект"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameProjectDialog({
  dialog,
  onOpenChange,
  sdk,
}: {
  dialog: { kind: "rename-project"; project: ListedProject } | null;
  onOpenChange: (open: boolean) => void;
  sdk: Sdk;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (dialog !== null) {
      setName(dialog.project.name);
      setBusy(false);
      setError(null);
    }
  }, [dialog]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (dialog === null || trimmed === "" || busy) return;
    setBusy(true);
    setError(null);
    try {
      await sdk.projects.update({
        projectId: dialog.project.id,
        name: trimmed,
      });
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  };

  return (
    <Dialog open={dialog !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Переименовать проект</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-label="Название проекта"
          />
          {error === null ? null : (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={busy || name.trim() === ""}>
              {busy ? "Сохранение…" : "Сохранить"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteProjectDialog({
  dialog,
  onOpenChange,
  sdk,
}: {
  dialog: { kind: "delete-project"; project: ListedProject } | null;
  onOpenChange: (open: boolean) => void;
  sdk: Sdk;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (dialog !== null) {
      setBusy(false);
      setError(null);
    }
  }, [dialog]);

  const confirm = async () => {
    if (dialog === null || busy) return;
    setBusy(true);
    setError(null);
    try {
      await sdk.projects.delete({ projectId: dialog.project.id });
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  };

  return (
    <Dialog open={dialog !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Удалить {dialog?.project.name ?? "проект"}?
          </DialogTitle>
          <DialogDescription>
            Проект и все его треды будут удалены из bb. Это действие нельзя
            отменить.
          </DialogDescription>
        </DialogHeader>
        {error === null ? null : (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button variant="destructive" disabled={busy} onClick={confirm}>
            {busy ? "Удаление…" : "Удалить проект"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreateSectionDialog({
  open,
  onOpenChange,
  sdk,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sdk: Sdk;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName("");
      setBusy(false);
      setError(null);
    }
  }, [open]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === "" || busy) return;
    setBusy(true);
    setError(null);
    try {
      await sdk.threadSections.create({ name: trimmed });
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Новая секция</DialogTitle>
          <DialogDescription>
            Секция группирует треды в сайдбаре и синхронизируется между
            устройствами.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Название секции"
            aria-label="Название секции"
          />
          {error === null ? null : (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={busy || name.trim() === ""}>
              {busy ? "Создание…" : "Создать секцию"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameSectionDialog({
  dialog,
  onOpenChange,
  sdk,
}: {
  dialog: { kind: "rename-section"; sectionId: string; name: string } | null;
  onOpenChange: (open: boolean) => void;
  sdk: Sdk;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (dialog !== null) {
      setName(dialog.name);
      setBusy(false);
      setError(null);
    }
  }, [dialog]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (dialog === null || trimmed === "" || busy) return;
    setBusy(true);
    setError(null);
    try {
      await sdk.threadSections.update({ id: dialog.sectionId, name: trimmed });
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  };

  return (
    <Dialog open={dialog !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Переименовать секцию</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-label="Название секции"
          />
          {error === null ? null : (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={busy || name.trim() === ""}>
              {busy ? "Сохранение…" : "Сохранить"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteSectionDialog({
  dialog,
  onOpenChange,
  sdk,
}: {
  dialog: { kind: "delete-section"; sectionId: string; name: string } | null;
  onOpenChange: (open: boolean) => void;
  sdk: Sdk;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (dialog !== null) {
      setBusy(false);
      setError(null);
    }
  }, [dialog]);

  const confirm = async () => {
    if (dialog === null || busy) return;
    setBusy(true);
    setError(null);
    try {
      await sdk.threadSections.delete({ id: dialog.sectionId });
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  };

  return (
    <Dialog open={dialog !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Удалить секцию {dialog?.name ?? ""}?
          </DialogTitle>
          <DialogDescription>
            Треды из секции не удалятся — они вернутся в общий список «Треды».
          </DialogDescription>
        </DialogHeader>
        {error === null ? null : (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button variant="destructive" disabled={busy} onClick={confirm}>
            {busy ? "Удаление…" : "Удалить секцию"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Menu of BB's own thread actions, built for one right-clicked thread. */
function ThreadActionsMenuContent({
  menu,
  threadId,
  onClose,
}: {
  menu: MenuState;
  threadId: string;
  onClose: () => void;
}) {
  const actionEntries = experimental_useThreadActions({ id: threadId });
  const entries: MenuEntry[] = [];
  let previousGroup: string | null = null;
  for (const entry of actionEntries) {
    if (previousGroup !== null && entry.group !== previousGroup) {
      entries.push("separator");
    }
    previousGroup = entry.group;
    const { action } = entry;
    const run = (value?: string) => {
      onClose();
      void action.run(value);
    };
    if (action.choices !== undefined) {
      entries.push({
        kind: "label",
        icon: action.icon,
        text: action.label,
      });
      for (const choice of action.choices.items) {
        entries.push({
          icon: choice.selected ? "Check" : "",
          label: choice.label,
          disabled: action.disabled,
          indent: true,
          onSelect: () => run(choice.id),
        });
      }
    } else {
      entries.push({
        icon: action.icon,
        label: action.label,
        detail: action.detail,
        destructive: action.variant === "destructive",
        disabled: action.disabled,
        onSelect: () => run(),
      });
    }
  }
  if (entries.length === 0) return null;
  return (
    <ContextMenuOverlay
      menu={menu}
      title={null}
      entries={entries}
      onClose={onClose}
    />
  );
}

function SidebarProjectMenuOverlay() {
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [menuProject, setMenuProject] = useState<ListedProject | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);

  useEffect(() => {
    const threadIdNear = (target: Element): string | null => {
      const pane = target.closest("[data-split-pane-id]") ?? document;
      const row = pane.querySelector("[data-timeline-row-id]");
      const rowId = row?.getAttribute("data-timeline-row-id") ?? null;
      if (rowId === null) return null;
      const separator = rowId.indexOf(":");
      return separator > 0 ? rowId.slice(0, separator) : null;
    };
    const onContextMenu = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      // Text editing, links, images, and the terminal keep the system menu
      // (copy/paste, Copy Link, Copy Image, the terminal's own menu).
      if (
        target.closest(
          'input, textarea, [contenteditable="true"], a[href], img, video, .xterm',
        ) !== null
      ) {
        return;
      }
      let opened = false;
      const open = (ctx: MenuContext) => {
        event.preventDefault();
        event.stopPropagation();
        opened = true;
        setMenu({ x: event.clientX, y: event.clientY, ctx });
      };
      const sidebar = target.closest('[data-sidebar="sidebar"]');
      if (sidebar !== null) {
        // Thread rows keep BB's own context menu.
        if (target.closest("[data-sidebar-thread-id]") !== null) return;
        const projectRow = target.closest("[data-sidebar-project-id]");
        if (projectRow !== null) {
          const projectId = projectRow.getAttribute("data-sidebar-project-id");
          if (projectId !== null && projectId !== "") {
            open({ kind: "project", projectId });
            return;
          }
        }
        const group = target.closest("[data-sidebar-sticky-group]");
        if (group !== null) {
          // A group with a label row is a section (or the loose "Треды"
          // bucket); a group holding a thread anchor is a thread row, so
          // its padding gets the thread menu too.
          const labelEl = group.querySelector('[data-sidebar="group-label"]');
          if (labelEl !== null) {
            open({
              kind: "section",
              sectionId: group.getAttribute("data-sidebar-section-id"),
              label: (labelEl.textContent ?? "").trim(),
            });
            return;
          }
          const threadAnchor = group.querySelector("[data-sidebar-thread-id]");
          const rowThreadId = threadAnchor?.getAttribute(
            "data-sidebar-thread-id",
          );
          if (rowThreadId !== null && rowThreadId !== undefined && rowThreadId !== "") {
            open({ kind: "thread", threadId: rowThreadId });
          }
          return;
        }
        // The sidebar header's New-thread button.
        if (target.closest('[aria-keyshortcuts="Shift+Meta+O"]') !== null) {
          open({ kind: "general" });
          return;
        }
        // The footer's Settings gear gets a quick-jump menu.
        if (target.closest('[aria-keyshortcuts="Meta+,"]') !== null) {
          open({ kind: "settings" });
          return;
        }
        // Other sidebar chrome (rail buttons, back/forward, hover buttons):
        // no menu, but no empty system menu either.
        if (
          target.closest(
            'button, a, input, textarea, select, [role="button"], [role="menu"], [role="menuitem"], [role="dialog"], [data-sidebar-overflow], [data-sidebar-customize-launch]',
          ) !== null
        ) {
          event.preventDefault();
          return;
        }
        open({ kind: "general" });
        return;
      }
      const main = target.closest("main");
      if (main !== null) {
        // Any timeline row (message text, dividers, tool rows) gets the
        // message menu; the row id carries the thread id.
        const row = target.closest("[data-timeline-row-id]");
        if (row !== null) {
          const rowId = row.getAttribute("data-timeline-row-id") ?? "";
          const separator = rowId.indexOf(":");
          const column = row.querySelector("[data-message-column]") ?? row;
          open({
            kind: "message",
            threadId: separator > 0 ? rowId.slice(0, separator) : null,
            text: (column.textContent ?? "").trim(),
          });
          return;
        }
        const header = target.closest("header");
        if (
          header !== null &&
          main.contains(header) &&
          target.closest(
            'button, a, select, [role="button"], [role="menu"], [role="menuitem"], [role="dialog"]',
          ) === null
        ) {
          const threadId = threadIdNear(target);
          if (threadId !== null) {
            open({ kind: "thread", threadId });
            return;
          }
        }
      }
      // Nothing handled: suppress the empty system menu everywhere except
      // where it earns its place — links, images, and open menus.
      if (
        !opened &&
        target.closest('a[href], img, video, [role="menu"]') === null
      ) {
        event.preventDefault();
      }
    };
    document.addEventListener("contextmenu", onContextMenu, true);
    return () => document.removeEventListener("contextmenu", onContextMenu, true);
  }, []);

  useEffect(() => {
    if (menu === null || menu.ctx.kind !== "project") {
      setMenuProject(null);
      return;
    }
    const projectId = menu.ctx.projectId;
    let cancelled = false;
    sdk.projects.list({ includePersonal: true }).then((projects) => {
      if (cancelled) return;
      setMenuProject(
        projects.find((project) => project.id === projectId) ?? null,
      );
    }, () => {
      if (!cancelled) setMenuProject(null);
    });
    return () => {
      cancelled = true;
    };
  }, [menu, sdk]);

  const closeMenu = useCallback(() => setMenu(null), []);

  const buildMenu = (): { title: string | null; entries: MenuEntry[] } => {
    if (menu === null) return { title: null, entries: [] };
    const { ctx } = menu;
    const newProject: MenuEntry = {
      icon: "FolderPlus",
      label: "Новый проект…",
      onSelect: () => {
        setDialog({ kind: "create-project" });
        closeMenu();
      },
    };
    const newSection: MenuEntry = {
      icon: "ListPlus",
      label: "Новая секция…",
      onSelect: () => {
        setDialog({ kind: "create-section" });
        closeMenu();
      },
    };
    if (ctx.kind === "project") {
      const entries: MenuEntry[] = [
        {
          icon: "Plus",
          label: "Новый тред здесь",
          onSelect: () => {
            navigate.toCompose({
              projectId: ctx.projectId,
              focusPrompt: true,
            });
            closeMenu();
          },
        },
        newProject,
      ];
      if (menuProject !== null && menuProject.kind === "standard") {
        entries.push(
          "separator",
          {
            icon: "Pencil",
            label: "Переименовать проект…",
            onSelect: () => {
              setDialog({ kind: "rename-project", project: menuProject });
              closeMenu();
            },
          },
          {
            icon: "Trash2",
            label: "Удалить проект…",
            destructive: true,
            onSelect: () => {
              setDialog({ kind: "delete-project", project: menuProject });
              closeMenu();
            },
          },
        );
      }
      return { title: menuProject?.name ?? null, entries };
    }
    if (ctx.kind === "section") {
      const entries: MenuEntry[] = [
        {
          icon: "Plus",
          label:
            ctx.sectionId === null ? "Новый тред" : "Новый тред в этом разделе",
          onSelect: () => {
            navigate.toCompose(
              ctx.sectionId === null
                ? { focusPrompt: true }
                : {
                    placement: { sectionId: ctx.sectionId, pinned: false },
                    focusPrompt: true,
                  },
            );
            closeMenu();
          },
        },
        newSection,
      ];
      if (ctx.sectionId !== null) {
        const sectionId = ctx.sectionId;
        const name = ctx.label;
        entries.push(
          "separator",
          {
            icon: "Pencil",
            label: "Переименовать секцию…",
            onSelect: () => {
              setDialog({ kind: "rename-section", sectionId, name });
              closeMenu();
            },
          },
          {
            icon: "Trash2",
            label: "Удалить секцию…",
            destructive: true,
            onSelect: () => {
              setDialog({ kind: "delete-section", sectionId, name });
              closeMenu();
            },
          },
        );
      }
      return { title: ctx.label === "" ? null : ctx.label, entries };
    }
    if (ctx.kind === "settings") {
      const go = (
        section: "general" | "appearance" | "plugins" | "updates",
        label: string,
        icon: string,
      ): MenuEntry => ({
        icon,
        label,
        onSelect: () => {
          navigate.experimental_toSettings({ section });
          closeMenu();
        },
      });
      return {
        title: "Настройки",
        entries: [
          go("general", "Общие", "Settings"),
          go("appearance", "Внешний вид", "Palette"),
          go("plugins", "Плагины", "Blocks"),
          go("updates", "Обновления", "Download"),
        ],
      };
    }
    if (ctx.kind === "message") {
      return {
        title: null,
        entries: [
          {
            icon: "Copy",
            label: "Копировать сообщение",
            disabled: ctx.text === "",
            onSelect: () => {
              closeMenu();
              void experimental_copyToClipboard({ text: ctx.text });
            },
          },
          ...(ctx.threadId === null
            ? []
            : [
                {
                  icon: "Link2",
                  label: "Копировать ссылку на тред",
                  onSelect: () => {
                    closeMenu();
                    const href = navigate.experimental_threadHref(
                      ctx.threadId as string,
                    );
                    void experimental_copyToClipboard({
                      text: new URL(href, window.location.origin).toString(),
                    });
                  },
                } satisfies MenuEntry,
              ]),
        ],
      };
    }
    return {
      title: null,
      entries: [
        {
          icon: "Plus",
          label: "Новый тред",
          onSelect: () => {
            navigate.toCompose({ focusPrompt: true });
            closeMenu();
          },
        },
        newProject,
        newSection,
      ],
    };
  };

  const { title, entries } = buildMenu();

  return (
    <>
      {menu !== null && menu.ctx.kind === "thread" ? (
        <ThreadActionsMenuContent
          menu={menu}
          threadId={menu.ctx.threadId}
          onClose={closeMenu}
        />
      ) : null}
      {menu !== null && menu.ctx.kind !== "thread" ? (
        <ContextMenuOverlay
          menu={menu}
          title={title}
          entries={entries}
          onClose={closeMenu}
        />
      ) : null}
      <CreateProjectDialog
        open={dialog?.kind === "create-project"}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        sdk={sdk}
        navigate={navigate}
      />
      <RenameProjectDialog
        dialog={dialog?.kind === "rename-project" ? dialog : null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        sdk={sdk}
      />
      <DeleteProjectDialog
        dialog={dialog?.kind === "delete-project" ? dialog : null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        sdk={sdk}
      />
      <CreateSectionDialog
        open={dialog?.kind === "create-section"}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        sdk={sdk}
      />
      <RenameSectionDialog
        dialog={dialog?.kind === "rename-section" ? dialog : null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        sdk={sdk}
      />
      <DeleteSectionDialog
        dialog={dialog?.kind === "delete-section" ? dialog : null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        sdk={sdk}
      />
    </>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({
    id: "sidebar-project-menu",
    component: SidebarProjectMenuOverlay,
  });
  app.slots.experimental_threadAction({
    id: "duplicate",
    title: "Дублировать",
    icon: "Copy",
    group: experimental_THREAD_ACTION_GROUPS.lifecycle,
    item: ({ thread, sdk, navigate }) => ({
      label: "Дублировать тред",
      icon: "Copy",
      run: async () => {
        try {
          const fork = await sdk.threads.fork({ sourceThreadId: thread.id });
          navigate.toThread(fork.id);
        } catch (cause) {
          experimental_showErrorToast({
            error: cause,
            fallbackMessage: "Не удалось дублировать тред",
          });
        }
      },
    }),
  });
});
