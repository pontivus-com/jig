import {
  Icon,
  List,
  ListItem,
  useAnimatedLayout,
} from "@astryxdesign/core";
import { useRef } from "react";
import type { Priority, Task } from "../../src/core/task";
import { historyByCompletionDate } from "../../src/core/planning";
import { formatCivilDate } from "./dates";
import { TaskActionMenu } from "./task-row";

export interface HistoryViewProps {
  readonly isReadOnly: boolean;
  readonly tasks: readonly Task[];
  readonly onSelect: (task: Task) => void;
  readonly onEdit: (task: Task) => void;
  readonly onReopen: (task: Task) => Promise<boolean>;
  readonly onSetPriority: (task: Task, priority: Priority) => Promise<boolean>;
  readonly onDelete: (task: Task) => void;
}

function completionTime(task: Task): string {
  if (task.completed_at === null) {
    return "";
  }
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(task.completed_at));
}

function HistoryTaskRow({
  isReadOnly,
  task,
  onSelect,
  onEdit,
  onReopen,
  onSetPriority,
  onDelete,
}: Readonly<{
  task: Task;
  isReadOnly: boolean;
  onSelect: (task: Task) => void;
  onEdit: (task: Task) => void;
  onReopen: (task: Task) => Promise<boolean>;
  onSetPriority: (task: Task, priority: Priority) => Promise<boolean>;
  onDelete: (task: Task) => void;
}>): React.ReactElement {
  return (
    <ListItem
      itemKey={task.id}
      className={`jig-history-task-row jig-task-priority-${task.priority.toLowerCase()}`}
      align="first-line"
      onClick={() => onSelect(task)}
      startContent={
        <span className="jig-history-complete-indicator" aria-hidden="true">
          <Icon icon="check" color="success" />
        </span>
      }
      label={<span className="jig-task-title">{task.title}</span>}
      description={
        <span className="jig-task-meta">
          {task.context === null ? null : (
            <span className="jig-task-meta-item">{task.context}</span>
          )}
          <span className="jig-task-meta-item">
            Scheduled {formatCivilDate(task.scheduled_date, {
              weekday: "short",
              day: "numeric",
            })}
          </span>
        </span>
      }
      endContent={
        <div className="jig-history-end">
          <time dateTime={task.completed_at ?? undefined}>
            {completionTime(task)}
          </time>
          <TaskActionMenu
            task={task}
            isDisabled={isReadOnly}
            onEdit={() => onEdit(task)}
            onToggleComplete={() => {
              void onReopen(task);
            }}
            onSetPriority={(priority) => {
              void onSetPriority(task, priority);
            }}
            onDelete={() => onDelete(task)}
          />
        </div>
      }
    />
  );
}

interface HistoryTaskListProps {
  readonly isReadOnly: boolean;
  readonly tasks: readonly Task[];
  readonly onSelect: (task: Task) => void;
  readonly onEdit: (task: Task) => void;
  readonly onReopen: (task: Task) => Promise<boolean>;
  readonly onSetPriority: (task: Task, priority: Priority) => Promise<boolean>;
  readonly onDelete: (task: Task) => void;
}

function HistoryTaskList({
  isReadOnly,
  tasks,
  onSelect,
  onEdit,
  onReopen,
  onSetPriority,
  onDelete,
}: HistoryTaskListProps): React.ReactElement {
  const listRef = useRef<HTMLUListElement>(null);
  const animatedLayout = useAnimatedLayout({ containerRef: listRef });

  return (
    <List
      ref={listRef}
      animatedLayout={animatedLayout}
      density="compact"
      edge="padded"
    >
      {tasks.map((task) => (
        <HistoryTaskRow
          key={task.id}
          isReadOnly={isReadOnly}
          task={task}
          onSelect={onSelect}
          onEdit={onEdit}
          onReopen={onReopen}
          onSetPriority={onSetPriority}
          onDelete={onDelete}
        />
      ))}
    </List>
  );
}

export function HistoryView({
  isReadOnly,
  tasks,
  onSelect,
  onEdit,
  onReopen,
  onSetPriority,
  onDelete,
}: HistoryViewProps): React.ReactElement {
  const timeZone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const groups = historyByCompletionDate(tasks, timeZone);

  return (
    <div className="jig-history-view">
      {groups.length === 0 ? (
        <p className="jig-empty-state">No completed tasks yet.</p>
      ) : (
        <div className="jig-history-groups">
          {groups.map((group) => (
            <section
              key={group.completion_date}
              aria-labelledby={`history-${group.completion_date}`}
              className="jig-history-group"
            >
              <div className="jig-history-group-heading">
                <h2 id={`history-${group.completion_date}`}>
                  {formatCivilDate(group.completion_date, {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                  })}
                </h2>
                <span className="jig-task-count">
                  {group.tasks.length} completed
                </span>
              </div>
              <HistoryTaskList
                isReadOnly={isReadOnly}
                tasks={group.tasks}
                onSelect={onSelect}
                onEdit={onEdit}
                onReopen={onReopen}
                onSetPriority={onSetPriority}
                onDelete={onDelete}
              />
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
