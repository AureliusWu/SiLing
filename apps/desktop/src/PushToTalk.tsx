import {useEffect, useRef, useState} from "react";

type Source = number | "keyboard";

export function PushToTalk({ready, control, mini = false}: {
  ready: boolean;
  control: (action: "ptt_start" | "ptt_stop" | "cancel") => Promise<void>;
  mini?: boolean;
}) {
  const [held, setHeld] = useState(false);
  const active = useRef<{source: Source; started: Promise<void>} | null>(null);
  const ending = useRef(false);

  function start(source: Source) {
    if (!ready || active.current || ending.current) return;
    active.current = {source, started: control("ptt_start")};
    setHeld(true);
  }

  function finish(action: "ptt_stop" | "cancel", source?: Source) {
    const press = active.current;
    if (!press || (source !== undefined && source !== press.source)) return;
    // An up event can also cause lostpointercapture. End exactly once, after start returns.
    active.current = null;
    ending.current = true;
    setHeld(false);
    void press.started.then(() => control(action)).finally(() => {ending.current = false;});
  }

  useEffect(() => {
    const cancel = () => finish("cancel");
    const visibility = () => {if (document.hidden) cancel();};
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", visibility);
      cancel();
    };
  }, []);

  return <button
    type="button"
    className="push-to-talk"
    disabled={!ready}
    aria-pressed={held}
    aria-keyshortcuts="Space"
    title="按住鼠标或空格说话，松开结束，按 Esc 取消"
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      start(event.pointerId);
    }}
    onPointerUp={event => finish("ptt_stop", event.pointerId)}
    onPointerCancel={event => finish("cancel", event.pointerId)}
    onLostPointerCapture={event => finish("cancel", event.pointerId)}
    onKeyDown={event => {
      if (event.key === "Escape") finish("cancel");
      if (event.code !== "Space" || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      if (!event.repeat) start("keyboard");
    }}
    onKeyUp={event => {
      if (event.code !== "Space") return;
      event.preventDefault();
      finish("ptt_stop", "keyboard");
    }}
    onBlur={() => finish("cancel", "keyboard")}
  >{mini ? "按住说话" : "按住说话 / 打断"}</button>;
}
