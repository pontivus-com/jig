import { useEffect, useRef, type TouchEvent } from "react";
import { todayCivilDate } from "../../dates";
import { JigIcon } from "../../jig-icons";
import {
  PlannerDateSection,
  PlannerEmptyState,
  type PlannerPresenterProps,
} from "../shared/planner-date-section";
import {
  isAtScrollStart,
  pullPreviewDistance,
  reachesPullToSyncThreshold,
  type PullPoint,
} from "./pull-to-sync";

export interface NarrowPlannerProps extends PlannerPresenterProps {
  readonly pullToSyncEnabled: boolean;
  readonly onPullToSync: () => void;
}

export function NarrowPlanner(
  props: NarrowPlannerProps,
): React.ReactElement {
  const today = todayCivilDate();
  const todaySectionRef = useRef<HTMLDivElement>(null);
  const initialTodayFocusHandledRef = useRef(false);
  const handledTodayScrollRequestRef = useRef<number | null>(null);
  const pullStartRef = useRef<PullPoint | null>(null);
  const pullSurfaceRef = useRef<HTMLDivElement>(null);
  const pullIconRef = useRef<HTMLDivElement>(null);

  const showPullDistance = (distance: number, ready = false): void => {
    const surface = pullSurfaceRef.current;
    if (surface === null) return;
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const visibleDistance = reducedMotion
      ? Math.min(24, distance * 0.25)
      : distance;
    surface.classList.toggle("jig-planner-pulling", visibleDistance > 0);
    surface.classList.toggle("jig-planner-pull-ready", ready);
    for (const element of surface.querySelectorAll<HTMLElement>(
      ".jig-planner-empty-state, .jig-planner-board-narrow",
    )) {
      element.style.transform = `translateY(${visibleDistance}px)`;
    }
    const icon = pullIconRef.current;
    if (icon !== null) {
      icon.style.opacity = String(Math.min(1, distance / 36));
      icon.style.transform = `translate(-50%, ${visibleDistance / 2}px) rotate(${reducedMotion ? 0 : distance * 2.5}deg)`;
    }
  };

  const onTouchStart = (event: TouchEvent<HTMLDivElement>): void => {
    pullStartRef.current = null;
    showPullDistance(0);
    if (!props.pullToSyncEnabled || event.touches.length !== 1) return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest(
        ".jig-task-drag-handle, .jig-task-completion-target, .jig-task-menu-trigger, .jig-date-add, .jig-task-reference-action, .jig-planner-empty-primary, input, textarea, select, a",
      )
    ) return;
    if (!isAtScrollStart(event.currentTarget)) return;
    const touch = event.touches.item(0);
    if (touch !== null) {
      pullStartRef.current = { x: touch.clientX, y: touch.clientY };
    }
  };

  const onTouchMove = (event: TouchEvent<HTMLDivElement>): void => {
    const start = pullStartRef.current;
    const touch = event.touches.item(0);
    if (start === null || touch === null || event.touches.length !== 1) {
      pullStartRef.current = null;
      showPullDistance(0);
      return;
    }
    if (!isAtScrollStart(event.currentTarget)) {
      showPullDistance(0);
      return;
    }
    const current = { x: touch.clientX, y: touch.clientY };
    showPullDistance(
      pullPreviewDistance(start, current),
      reachesPullToSyncThreshold(start, current),
    );
  };

  const onTouchEnd = (event: TouchEvent<HTMLDivElement>): void => {
    const start = pullStartRef.current;
    pullStartRef.current = null;
    showPullDistance(0);
    const touch = event.changedTouches.item(0);
    if (
      start !== null && touch !== null &&
      isAtScrollStart(event.currentTarget) &&
      reachesPullToSyncThreshold(start, { x: touch.clientX, y: touch.clientY })
    ) {
      props.onPullToSync();
    }
  };

  useEffect(() => {
    if (initialTodayFocusHandledRef.current) {
      return;
    }
    if (
      !props.focusCurrentDayOnMount ||
      !props.displayedDates.includes(today)
    ) {
      initialTodayFocusHandledRef.current = true;
      props.onInitialTodayFocusHandled();
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      todaySectionRef.current?.scrollIntoView({
        block: "start",
        inline: "nearest",
        behavior: "auto",
      });
      initialTodayFocusHandledRef.current = true;
      props.onInitialTodayFocusHandled();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    props.displayedDates,
    props.focusCurrentDayOnMount,
    props.onInitialTodayFocusHandled,
    today,
  ]);

  useEffect(() => {
    if (
      props.todayScrollRequest === null ||
      handledTodayScrollRequestRef.current === props.todayScrollRequest ||
      !props.displayedDates.includes(today)
    ) {
      return;
    }
    const request = props.todayScrollRequest;
    const frame = window.requestAnimationFrame(() => {
      const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      todaySectionRef.current?.scrollIntoView({
        block: "start",
        inline: "nearest",
        behavior: reducedMotion ? "auto" : "smooth",
      });
      handledTodayScrollRequestRef.current = request;
      props.onTodayScrollHandled();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    props.displayedDates,
    props.onTodayScrollHandled,
    props.todayScrollRequest,
    today,
  ]);

  return (
    <div
      ref={pullSurfaceRef}
      className="jig-planner-surface"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => {
        pullStartRef.current = null;
        showPullDistance(0);
      }}
    >
        <div ref={pullIconRef} className="jig-planner-pull-icon" aria-hidden="true">
          <JigIcon name="refresh" color="inherit" size="md" />
        </div>
        <PlannerEmptyState
          isReadOnly={props.isReadOnly}
          dates={props.displayedDates}
          tasks={props.tasks}
          onAdd={props.onAdd}
        />
        <div
          className="jig-week-board jig-planner-board-narrow"
          role="group"
          aria-label="Planner week"
        >
          {props.displayedDates.map((date) => (
            <PlannerDateSection
              isReadOnly={props.isReadOnly}
              key={date}
              tasks={props.tasks}
              recurrences={props.recurrences}
              now={props.now}
              date={date}
              today={today}
              todaySectionRef={todaySectionRef}
              selectedTask={props.selectedTask}
              onSelectTask={props.onSelectTask}
              onAdd={props.onAdd}
              onEdit={props.onEdit}
              onToggleComplete={props.onToggleComplete}
              onSetPriority={props.onSetPriority}
              onDelete={props.onDelete}
              onMove={props.onMove}
            />
          ))}
        </div>
    </div>
  );
}
