import { useAutoplay } from './autoplay';

/**
 * The box that turns autoplay of incoming voice messages on and off (owner 2026-11-23). It lives in the More menu of a thread's header and of a direct-message conversation's
 * (P42-03), so it no longer takes the title's room; the choice is remembered as before.
 */
export function AutoplaySwitch() {
  const [on, set] = useAutoplay();
  return (
    <label className="menu-item vp-auto" title="Play incoming voice messages here by themselves" data-testid="voice-autoplay-switch">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} data-testid="voice-autoplay-box" />
      <span>Autoplay voice</span>
    </label>
  );
}
