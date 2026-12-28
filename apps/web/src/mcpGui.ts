import { toCanvas } from 'html-to-image';
import { z } from 'zod';
import { useProjectStore } from './store';
import type { Proposal } from './mcpData';

const privateUi =
  '[data-mcp-private], [data-testid="export-mcp"], [data-testid^="bug-"], dialog[aria-labelledby="buildings-title"],input[type=password],input[type=file],.set-aside';
const selector =
  'button,input,textarea,select,summary,[role=tab],[role=button],[role=option],[role^=menuitem],[role=checkbox],[role=switch],[role=combobox],[draggable=true],.konvajs-content,canvas,svg[tabindex],[data-testid=editor]';
const actions = z.strictObject({
  ref: z.string(),
  action: z.enum(['click', 'doubleClick', 'set', 'drag', 'scroll', 'wheel', 'hover', 'key']),
  value: z.string().max(4096).optional(),
  x: z.number().nonnegative().optional(),
  y: z.number().nonnegative().optional(),
  toX: z.number().nonnegative().optional(),
  toY: z.number().nonnegative().optional(),
  deltaY: z.number().min(-2000).max(2000).optional(),
  shift: z.boolean().optional(),
  alt: z.boolean().optional(),
  ctrl: z.boolean().optional(),
});
function field(el: HTMLElement) {
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLSelectElement ||
    el instanceof HTMLTextAreaElement
  );
}
function label(el: HTMLElement) {
  return (
    el.getAttribute('aria-label') ||
    el.title ||
    (field(el) ? el.labels?.[0]?.innerText : el.innerText) ||
    el.getAttribute('placeholder') ||
    el.dataset.testid ||
    el.tagName
  )
    .trim()
    .slice(0, 200);
}
function blocked(el: HTMLElement) {
  return (
    !!el.closest(privateUi + ',a,[disabled],[aria-disabled=true],.history-tools,.building-grid') ||
    /zamkn|odemkn|unlock|lock(ed)?\b/i.test(label(el)) ||
    // horní lišta je zavřená, dokud ji tlačítko nepovolí: Moje stavby, deník a rozpočet s fakturami jsou soukromé
    el.matches('input[type=hidden],.buildings-link:not([data-mcp-open])') ||
    el.closest('label')?.querySelector('input[type=password],input[type=file]') != null
  );
}
function visible(el: HTMLElement) {
  const b = el.getBoundingClientRect();
  return (
    el.isConnected &&
    b.width > 0 &&
    b.height > 0 &&
    getComputedStyle(el).visibility === 'visible' &&
    !el.closest('[hidden],[inert],[aria-hidden=true]') &&
    !el.closest(privateUi)
  );
}
function describe(el: HTMLElement) {
  const b = el.getBoundingClientRect();
  const editor = el.closest<HTMLElement>('[data-testid=editor]');
  return {
    role: el.matches('.konvajs-content')
      ? 'drawing'
      : el.getAttribute('role') || el.tagName.toLowerCase(),
    code: el.dataset.code,
    label: el.matches('.konvajs-content') ? 'Výkres' : label(el),
    testId: el.dataset.testid,
    type: el instanceof HTMLInputElement ? el.type : undefined,
    value: field(el) ? el.value.slice(0, 4096) : undefined,
    checked: el instanceof HTMLInputElement ? el.checked : el.getAttribute('aria-checked'),
    selected: el.getAttribute('aria-selected'),
    disabled: blocked(el),
    options:
      el instanceof HTMLSelectElement
        ? Array.from(el.options, (o) => ({ label: o.label, value: o.value, disabled: o.disabled }))
        : undefined,
    x: Math.round(b.x),
    y: Math.round(b.y),
    width: Math.round(b.width),
    height: Math.round(b.height),
    drawing: editor
      ? { scale: editor.dataset.scale, ox: editor.dataset.ox, oy: editor.dataset.oy }
      : undefined,
  };
}
function checkScreen() {
  const dialog = document.querySelector(
    'dialog[open][data-mcp-private],dialog[open][aria-labelledby="buildings-title"],[data-testid=bug-dialog]',
  );
  if (dialog)
    throw Error(
      'Zavři soukromé okno „' +
        (dialog.getAttribute('aria-label') ||
          dialog.querySelector('h1,h2,h3')?.textContent ||
          (dialog.hasAttribute('data-mcp-private')
            ? 'ElektroDesign MCP'
            : dialog.hasAttribute('data-testid')
              ? 'Nahlásit chybu'
              : 'Moje stavby')) +
        '“.',
    );
}
export async function screenImage() {
  checkScreen();
  const canvas = await toCanvas(document.body, {
    width: innerWidth,
    height: innerHeight,
    pixelRatio: Math.min(1, 1600 / innerWidth, 1200 / innerHeight),
    skipFonts: true,
    filter: (n) => !(n instanceof Element && n.closest(privateUi)),
  });
  checkScreen();
  for (const q of [0.85, 0.6, 0.4]) {
    const data = canvas.toDataURL('image/jpeg', q).split(',')[1];
    if (data && data.length < 920000) return { type: 'image', mimeType: 'image/jpeg', data };
  }
  throw Error('Náhled je příliš velký.');
}
export function guiSession() {
  const refs = new Map<string, { el: HTMLElement; signature: string }>();
  let project = useProjectStore.getState().project;
  function signatureOf(el: HTMLElement) {
    const { mainView, floorId, selection, multi, tool, settings, wallDrawing, pick } =
      useProjectStore.getState();
    return JSON.stringify([
      describe(el),
      mainView,
      floorId,
      selection,
      multi,
      tool,
      settings,
      wallDrawing,
      pick,
    ]);
  }
  function state(args: unknown) {
    checkScreen();
    const { search, offset } = z
      .strictObject({ search: z.string().default(''), offset: z.int().nonnegative().default(0) })
      .parse(args);
    if (refs.size > 1500 || project !== useProjectStore.getState().project) {
      project = useProjectStore.getState().project;
      refs.clear();
    }
    const controls = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
      (el) =>
        visible(el) &&
        !el.matches('.konvajs-content canvas') &&
        [
          label(el),
          el.dataset.testid,
          el.dataset.code,
          el.matches('.konvajs-content') ? 'drawing' : '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(search.toLowerCase()),
    );
    const store = useProjectStore.getState();
    return {
      width: innerWidth,
      height: innerHeight,
      view: store.mainView,
      floorId: store.floorId,
      tool: store.tool,
      deviceCode: store.settings.deviceCode,
      selection: store.selection,
      total: controls.length,
      offset,
      controls: controls.slice(offset, offset + 60).map((el) => {
        const info = describe(el),
          ref = crypto.randomUUID();
        refs.set(ref, { el, signature: signatureOf(el) });
        return { ref, ...info };
      }),
    };
  }
  function preview(args: unknown): Proposal {
    checkScreen();
    const a = actions.parse(args),
      target = refs.get(a.ref);
    if (!target) throw Error('Obnov gui_state a použij vrácenou referenci.');
    const { el, signature } = target;
    const verify = () => {
      checkScreen();
      if (
        !visible(el) ||
        blocked(el) ||
        project !== useProjectStore.getState().project ||
        signature !== signatureOf(el)
      )
        throw Error('Prvek je chráněný, nedostupný nebo se změnil. Obnov gui_state.');
    };
    verify();
    const box = el.getBoundingClientRect();
    const point = (x: number, y: number) => {
      if (x >= box.width || y >= box.height) throw Error('Bod mimo prvek.');
      const clientX = box.left + x,
        clientY = box.top + y;
      const hit = document.elementFromPoint(clientX, clientY);
      if (!hit || !el.contains(hit) || hit.closest(privateUi) || hit.closest('a'))
        throw Error('Prvek je zakrytý nebo mimo obrazovku.');
      return { clientX, clientY };
    };
    const start = () => point(a.x ?? box.width / 2, a.y ?? box.height / 2);
    const surface = el.matches('.konvajs-content,canvas,[data-testid=editor]');
    if (a.action === 'set') {
      if (
        !field(el) ||
        a.value === undefined ||
        el.matches(
          '[readonly],input[type=checkbox],input[type=radio],input[type=submit],input[type=button]',
        )
      )
        throw Error('Použij editovatelné pole s hodnotou.');
      if (
        el instanceof HTMLSelectElement &&
        !Array.from(el.options).some((o) => !o.disabled && o.value === a.value)
      )
        throw Error('Volba není dostupná.');
    } else if (a.action === 'drag' && (a.toX === undefined || a.toY === undefined))
      throw Error('Chybí konec přetažení.');
    else if (
      a.action === 'key' &&
      ![
        'Enter',
        'Escape',
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'Delete',
        'Backspace',
        ' ',
      ].includes(a.value ?? '')
    )
      throw Error('Nepodporovaná klávesa.');
    else if ((a.action === 'wheel' || a.action === 'scroll') && !a.deltaY)
      throw Error('Chybí deltaY.');
    if (a.action !== 'scroll') start();
    const perform = () => {
      verify();
      if (a.action === 'scroll') {
        let node: HTMLElement | null = el;
        while (node && node.scrollHeight <= node.clientHeight) node = node.parentElement;
        (node ?? window).scrollBy(0, a.deltaY!);
        return;
      }
      const from = start();
      if (a.action === 'set' && field(el)) {
        el.focus();
        const proto =
          el instanceof HTMLSelectElement
            ? HTMLSelectElement.prototype
            : el instanceof HTMLTextAreaElement
              ? HTMLTextAreaElement.prototype
              : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, a.value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur();
        return;
      }
      if (a.action === 'key') {
        el.focus();
        for (const type of ['keydown', 'keyup'])
          el.dispatchEvent(
            new KeyboardEvent(type, { bubbles: true, cancelable: true, key: a.value! }),
          );
        return;
      }
      const base = {
        bubbles: true,
        cancelable: true,
        view: window,
        shiftKey: !!a.shift,
        altKey: !!a.alt,
        ctrlKey: !!a.ctrl,
      };
      if (a.action === 'wheel') {
        el.dispatchEvent(new WheelEvent('wheel', { ...base, ...from, deltaY: a.deltaY! }));
        return;
      }
      const receiver = el.querySelector<HTMLElement>('.konvajs-content') ?? el;
      const mouse = (type: string, pt: typeof from, buttons = 0, detail = 1) => {
        const init = { ...base, ...pt, buttons, detail };
        if (type.startsWith('mouse'))
          receiver.dispatchEvent(
            new PointerEvent(type.replace('mouse', 'pointer'), {
              ...init,
              pointerId: 1,
              pointerType: 'mouse',
              isPrimary: true,
            }),
          );
        receiver.dispatchEvent(new MouseEvent(type, init));
      };
      if (a.action === 'hover') {
        mouse('mouseover', from);
        mouse('mousemove', from);
        return;
      }
      if (a.action === 'drag') {
        const end = point(a.toX!, a.toY!);
        mouse('mousemove', from);
        mouse('mousedown', from, 1);
        for (let i = 1; i <= 12; i++)
          mouse(
            'mousemove',
            {
              clientX: from.clientX + ((end.clientX - from.clientX) * i) / 12,
              clientY: from.clientY + ((end.clientY - from.clientY) * i) / 12,
            },
            1,
          );
        mouse('mouseup', end);
        return;
      }
      const count = a.action === 'doubleClick' ? 2 : 1;
      for (let i = 1; i <= count; i++) {
        if (surface || el.getAttribute('aria-haspopup')) {
          mouse('mousemove', from);
          mouse('mousedown', from, 1, i);
          mouse('mouseup', from, 0, i);
        }
        mouse('click', from, 0, i);
      }
      if (count === 2) mouse('dblclick', from, 0, 2);
    };
    const params = { ...a, ref: undefined };
    return {
      proposalId: crypto.randomUUID(),
      project: useProjectStore.getState().project,
      commands: [],
      lines: ['Webový editor · ' + describe(el).label, JSON.stringify(params)],
      perform,
    };
  }
  return { state, preview };
}
