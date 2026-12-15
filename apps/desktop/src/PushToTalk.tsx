import {useCallback, useEffect, useRef, useState} from "react";
import type {GestureAction} from "../../../packages/contracts";

type Source = number | "keyboard";
type Press = {source: Source; id: string; epoch: string; retries: number};

export function PushToTalk({ready, captureEpoch, control, mini = false}: {
  ready: boolean;
  captureEpoch?: string;
  control: (action: GestureAction, gesture: string, captureEpoch: string) => Promise<void>;
  mini?: boolean;
}) {
  const [held, setHeld] = useState(false);
  const active = useRef<Press | null>(null);
  const ending = useRef<Press | null>(null);
  const pendingCancels = useRef(new Map<Press, number>());

  const cancel = useCallback((press: Press) => {
    pendingCancels.current.delete(press);
    void control("ptt_cancel", press.id, press.epoch).catch(() => {
      // Back off through the maximum 30s recording window. Never retry
      // a start, or send a global stop that could silence another window.
      if (press.retries >= 11) return;
      const delay = Math.min(150 * 2 ** press.retries++, 5000);
      pendingCancels.current.set(press, performance.now() + delay);
    });
  }, [control]);

  function start(source: Source) {
    if (!ready || !captureEpoch || active.current || ending.current) return;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    const press = {source, id, epoch: captureEpoch, retries: 0};
    active.current = press;
    setHeld(true);
    void control("ptt_start", id, captureEpoch).catch(() => {
      if (active.current !== press) return;
      active.current = null;
      setHeld(false);
      cancel(press);
    });
  }

  const finish = useCallback((action: "ptt_stop" | "ptt_cancel", source?: Source) => {
    const press = active.current;
    if (!press || (source !== undefined && source !== press.source)) return;
    active.current = null;
    ending.current = press;
    setHeld(false);
    // Do not wait for the start reply while the user is no longer holding.
    // The service remembers even a release delivered before its start.
    void control(action, press.id, press.epoch).catch(() => {
      if (ending.current !== press) return;
      cancel(press);
    }).finally(() => {
      if (ending.current === press) ending.current = null;
    });
  }, [control, cancel]);

  useEffect(() => {
    const press = active.current ?? ending.current;
    if (press && (!ready || press.epoch !== captureEpoch)) {
      active.current = ending.current = null;
      setHeld(false);
      if (press.epoch === captureEpoch) cancel(press);
    }
  }, [ready, captureEpoch, cancel]);

  // Each status poll renders this control even if ready never toggles.
  // Only failed requests enter the map; a retry is removed before sending.
  useEffect(() => {
    for (const [press, retryAt] of pendingCancels.current) {
      if (press.epoch !== captureEpoch) pendingCancels.current.delete(press);
      else if (ready && performance.now() >= retryAt) cancel(press);
    }
  });

  useEffect(() => {
    const onBlur = () => finish("ptt_cancel");
    const visibility = () => {if (document.hidden) onBlur();};
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", visibility);
      onBlur();
    };
  }, [finish]);

  return <button
    type="button"
    className="push-to-talk"
    disabled={!ready || !captureEpoch}
    aria-pressed={held}
    aria-keyshortcuts="Space"
    title="按住鼠标或空格说话，松开结束，按 Esc 取消"
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      start(event.pointerId);
    }}
    onPointerUp={event => finish("ptt_stop", event.pointerId)}
    onPointerCancel={event => finish("ptt_cancel", event.pointerId)}
    onLostPointerCapture={event => finish("ptt_cancel", event.pointerId)}
    onKeyDown={event => {
      if (event.key === "Escape") finish("ptt_cancel");
      if (event.code !== "Space" || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      if (!event.repeat) start("keyboard");
    }}
    onKeyUp={event => {
      if (event.code !== "Space") return;
      event.preventDefault();
      finish("ptt_stop", "keyboard");
    }}
    onBlur={() => finish("ptt_cancel", "keyboard")}
  >{mini ? "按住说话" : "按住说话 / 打断"}</button>;
}
