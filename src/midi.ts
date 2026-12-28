export type MidiStatus = 'unsupported' | 'off' | 'denied' | 'none' | 'on';
export interface MidiHandlers {
  on(p: number, vel: number, time: number): void;
  off(p: number, time: number): void;
  pedal(down: boolean): void;
  status(s: MidiStatus, name: string): void;
}

export async function connectMidi(h: MidiHandlers): Promise<void> {
  if (!navigator.requestMIDIAccess) return h.status('unsupported', '');
  let access: MIDIAccess;
  try { access = await navigator.requestMIDIAccess({ sysex: false }); }
  catch { return h.status('denied', ''); }
  const held = new Set<number>();
  const listen = () => {
    // Android lists a loopback port that is not a real keyboard.
    const inputs = [...access.inputs.values()].filter((i) => i.state === 'connected' && !/midi through/i.test(i.name ?? ''));
    for (const i of inputs) i.onmidimessage = (e) => {
      const d = e.data; if (!d || d.length < 2) return;
      const type = d[0] & 0xf0, t = e.timeStamp || performance.now();
      if (type === 0x90 && d[2] > 0) { held.add(d[1]); h.on(d[1], d[2], t); }
      else if (type === 0x80 || type === 0x90) { held.delete(d[1]); h.off(d[1], t); }
      else if (type === 0xb0 && d[1] === 64) h.pedal(d[2] >= 64);
    };
    if (!inputs.length) { // unplugged mid-note: do not leave notes ringing
      for (const p of held) h.off(p, performance.now());
      held.clear(); h.pedal(false);
    }
    h.status(inputs.length ? 'on' : 'none', inputs.map((i) => i.name).filter(Boolean).join(', '));
  };
  access.onstatechange = listen;
  listen();
}
/** Already allowed on an earlier visit? Then connect without asking. */
export async function midiAllowed(): Promise<boolean> {
  try { return (await navigator.permissions.query({ name: 'midi' as PermissionName })).state === 'granted'; }
  catch { return false; }
}
