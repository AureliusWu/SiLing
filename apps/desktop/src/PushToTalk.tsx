import {useCallback, useEffect, useRef, useState} from "react";
import type {GestureAction} from "../../../packages/contracts";

type Source = number | "keyboard";
type Press = {source: Source; id: string; epoch: string; started: Promise<void>};

export function PushToTalk({ready, captureEpoch, control, mini = false}: {
  ready: boolean;
  captureEpoch?: string;
  control: (action: GestureAction, gesture: string, captureEpoch: string) => Promise<void>;
  mini?: boolean;
}) {
  const [held, setHeld] = useState(false);
  const active = useRef<Press | null>(null);
  const ending = useRef<Press | null>(null);
  const pendingCancel = useRef<Press | null>(null);

  const cancel = useCallback((press: Press) => {
    // A lost start reply does not prove the service never started recording.
    // Retrying only this gesture is safe even after another window takes over.
    void press.started.catch(() => {}).then(() => control("ptt_cancel", press.id, press.epoch))
      .then(() => {
        if (pendingCancel.current === press) pendingCancel.current = null;
      }, () => { /* If transport is down, retry when the same capture reconnects. */ });
  }, [control]);

  function start(source: Source) {
    if (!ready || !captureEpoch || active.current || ending.current) return;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    const press = {source, id, epoch: captureEpoch, started: control("ptt_start", id, captureEpoch)};
    active.current = press;
    setHeld(true);
    void press.started.catch(() => {
      if (active.current !== press) return;
      active.current = null;
      setHeld(false);
      pendingCancel.current = press;
      cancel(press);
    });
  }

  const finish = useCallback((action: "ptt_stop" | "ptt_cancel", source?: Source) => {
    const press = active.current;
    if (!press || (source !== undefined && source !== press.source)) return;
    active.current = null;
    ending.current = press;
    setHeld(false);
    void press.started.then(() => control(action, press.id, press.epoch)).catch(() => {
      if (ending.current !== press) return;
      pendingCancel.current = press;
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
      if (press.epoch === captureEpoch) {
        pendingCancel.current = press;
        cancel(press);
      }
    }
    const retry = pendingCancel.current;
    if (retry && retry.epoch !== captureEpoch) pendingCancel.current = null;
    else if (retry && ready) cancel(retry);
  }, [ready, captureEpoch, cancel]);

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
