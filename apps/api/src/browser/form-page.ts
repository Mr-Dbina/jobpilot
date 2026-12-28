import type { FieldKind } from '@jobpilot/shared';
import type { Page } from 'playwright';
import type { FormTarget } from './browser-manager.ts';

/** One control of an application form, as it is on the page now. */
export type FormField = {
  /** Its place among the page's inputs. A radio group has its first one's. */
  index: number;
  label: string;
  kind: FieldKind;
  value: string;
  required: boolean;
};

const controls = 'input, select, textarea';

/**
 * Reads the form as the portal would get it, or undefined when the page has
 * none. Hidden inputs belong to the portal and are left out.
 */
export function readForm(page: Page, selector: string) {
  return page.evaluate(
    ([selector, controls]) => {
      const form = document.querySelector(selector);
      if (!(form instanceof HTMLFormElement)) return undefined;
      const clean = (text: string | null | undefined) =>
        (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
      const textOf = (element: Element | null | undefined) => {
        const copy = element?.cloneNode(true) as Element | undefined;
        copy?.querySelectorAll(controls).forEach((node) => node.remove());
        return clean(copy?.textContent);
      };
      type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      const all = [...document.querySelectorAll<Control>(controls)];
      const nameOf = (control: Control) =>
        textOf(control.labels?.[0]) ||
        clean(control.getAttribute('aria-label')) ||
        clean(control.getAttribute('placeholder')) ||
        clean(control.name) ||
        'Field without a name';

      const fields: {
        index: number;
        label: string;
        kind: 'text' | 'choice' | 'check' | 'file' | 'password';
        value: string;
        required: boolean;
      }[] = [];
      const groups = new Set<string>();
      for (const [index, control] of all.entries()) {
        if (control.form !== form || control.disabled) continue;
        const { type, required } = control;
        if (['hidden', 'submit', 'button', 'reset', 'image'].includes(type)) {
          continue;
        }
        // Left out: a trap for bots, which must stay empty.
        if (type !== 'file' && !control.value && !control.checkVisibility()) {
          continue;
        }
        const field = { index, label: nameOf(control), required };
        if (control instanceof HTMLSelectElement) {
          const chosen = [...control.selectedOptions]
            .filter((option) => option.value)
            .map((option) => clean(option.textContent));
          fields.push({ ...field, kind: 'choice', value: chosen.join(', ') });
        } else if (type === 'radio') {
          if (groups.has(control.name)) continue;
          groups.add(control.name);
          const group = all.filter(
            (other): other is HTMLInputElement =>
              other instanceof HTMLInputElement &&
              other.form === form &&
              other.type === 'radio' &&
              other.name === control.name,
          );
          const chosen = group.find((radio) => radio.checked);
          fields.push({
            index,
            label:
              textOf(control.closest('fieldset')?.querySelector('legend')) ||
              clean(control.name),
            kind: 'choice',
            value: chosen ? nameOf(chosen) : '',
            required: group.some((radio) => radio.required),
          });
        } else if (control instanceof HTMLInputElement && type === 'checkbox') {
          const value = control.checked ? 'Yes' : '';
          fields.push({ ...field, kind: 'check', value });
        } else if (control instanceof HTMLInputElement && type === 'file') {
          const names = [...(control.files ?? [])].map((file) => file.name);
          fields.push({ ...field, kind: 'file', value: names.join(', ') });
        } else if (type === 'password') {
          fields.push({ ...field, kind: 'password', value: '' });
        } else {
          fields.push({ ...field, kind: 'text', value: control.value });
        }
      }

      // A page can name an input "action", which hides form.action.
      const attribute = (element: Element | undefined, name: string) =>
        element && Element.prototype.getAttribute.call(element, name);
      const button = [
        ...document.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
          'button, input',
        ),
      ].find(
        (element) =>
          element.form === form && ['submit', 'image'].includes(element.type),
      );
      const url = new URL(
        attribute(button, 'formaction') ||
          attribute(form, 'action') ||
          document.URL,
        document.baseURI,
      );
      url.hash = '';
      const method =
        attribute(button, 'formmethod') || attribute(form, 'method') || 'get';
      const target: FormTarget = {
        method: method.toUpperCase(),
        url: url.href,
      };
      return { fields, target, canSubmit: button !== undefined };
    },
    [selector, controls] as const,
  );
}

/** The field a snapshot ref points at, by index, or -1. */
export function fieldOfRef(page: Page, ref: string) {
  return page.locator(`aria-ref=${ref}`).evaluate(
    (node, controls) => {
      if (window !== window.top) return -1;
      const all = [...document.querySelectorAll(controls)];
      const label = node.closest('label');
      const control = node.matches(controls)
        ? node
        : (node.querySelector(controls) ?? label?.control);
      const first =
        control instanceof HTMLInputElement && control.type === 'radio'
          ? all.find(
              (other) =>
                other instanceof HTMLInputElement &&
                other.type === 'radio' &&
                other.form === control.form &&
                other.name === control.name,
            )
          : control;
      return first ? all.indexOf(first) : -1;
    },
    controls,
    { timeout: 3000 },
  );
}

async function elementAt(page: Page, index: number) {
  const handle = await page.evaluateHandle(
    ([controls, index]) => document.querySelectorAll(controls)[index],
    [controls, index] as const,
  );
  const element = handle.asElement();
  if (!element) throw new Error('A field is no longer on the page.');
  return element;
}

/**
 * Puts an answer into a field. Returns false when the answer does not fit it,
 * and leaves the field as it was.
 */
export async function fillField(
  page: Page,
  field: FormField,
  answer: string,
): Promise<boolean> {
  const options = { timeout: 5000 };
  const element = await elementAt(page, field.index);

  if (field.kind === 'text') {
    const fits = await element.evaluate(
      (node, length) =>
        (node as HTMLInputElement).maxLength < 0 ||
        (node as HTMLInputElement).maxLength >= length,
      answer.length,
    );
    if (!fits) return false;
    try {
      await element.fill(answer, options);
    } catch {
      return false;
    }
    const isValid = await element.evaluate((node) =>
      (node as HTMLInputElement).checkValidity(),
    );
    if (!isValid) await element.fill('', options);
    return isValid;
  }

  if (field.kind === 'check') {
    const word = /^(yes|no)\b/i.exec(answer.trim())?.[1]?.toLowerCase();
    if (!word) return false;
    await element.setChecked(word === 'yes', options);
    return true;
  }

  if (field.kind === 'choice') {
    const choices = await element.evaluate((node, controls) => {
      if (node instanceof HTMLSelectElement) {
        return [...node.options].map((option, index) => ({
          index,
          text: option.value ? (option.textContent ?? '') : '',
        }));
      }
      const radio = node as HTMLInputElement;
      return [...document.querySelectorAll(controls)].flatMap((other, index) =>
        other instanceof HTMLInputElement &&
        other.type === 'radio' &&
        other.form === radio.form &&
        other.name === radio.name
          ? [{ index, text: other.labels?.[0]?.textContent ?? other.value }]
          : [],
      );
    }, controls);
    const text = matchOption(
      choices.map((choice) => choice.text),
      answer,
    );
    const choice = choices.find((item) => item.text === text);
    if (text === undefined || !choice) return false;
    const isSelect = await element.evaluate(
      (node) => node instanceof HTMLSelectElement,
    );
    if (isSelect) {
      await element.selectOption({ index: choice.index }, options);
    } else {
      await (await elementAt(page, choice.index)).check(options);
    }
    return true;
  }
  return false;
}

export async function attachFile(
  page: Page,
  field: FormField,
  file: { name: string; mimeType: string; buffer: Buffer },
) {
  const element = await elementAt(page, field.index);
  await element.setInputFiles(file, { timeout: 5000 });
}

/** Presses the form's own submit button. */
export async function pressSubmit(page: Page, selector: string) {
  const handle = await page.evaluateHandle((selector) => {
    const form = document.querySelector(selector);
    return [
      ...document.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
        'button, input',
      ),
    ].find(
      (element) =>
        element.form === form && ['submit', 'image'].includes(element.type),
    );
  }, selector);
  await handle.asElement()?.click({ timeout: 4000 });
}

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * The one option that the answer states, or undefined. "Remote or hybrid"
 * matches two, and "not remote" none, so both are left to the user.
 */
export function matchOption(options: string[], answer: string) {
  const said = words(answer);
  const usable = options.filter((option) => words(option));
  const only = (test: (option: string) => boolean) => {
    const found = usable.filter((option) => test(words(option)));
    return found.length === 1 ? found[0] : undefined;
  };
  const exact = only((option) => option === said);
  if (exact !== undefined) return exact;
  const lead = /^(yes|no)\b/.exec(said)?.[1];
  if (lead) return only((option) => option === lead);
  if (/\b(not|no|never|except|but|nor|without)\b/.test(said)) return undefined;
  return only((option) => ` ${said} `.includes(` ${option} `));
}
