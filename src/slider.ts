export type Slider = [string, number, number, number, string, number, string];

export function slider([key, min, max, step, unit, value]: Slider, change: (key: string, value: number) => void) {
  const row = document.querySelector<HTMLTemplateElement>("#slider")!.content.cloneNode(true) as DocumentFragment;
  const [label, suffix] = row.querySelectorAll("span");
  label.textContent = key;
  suffix.textContent = unit;
  const [range, number] = row.querySelectorAll("input");
  for (const control of [range, number]) Object.assign(control, { min, max, step, value });
  number.value = range.value;
  number.setAttribute("aria-label", "Set " + key);
  range.oninput = () => {
    number.value = range.value;
    change(key, range.valueAsNumber);
  };
  number.oninput = () => {
    if (!number.value || !number.validity.valid) return;
    range.value = number.value;
    change(key, range.valueAsNumber);
  };
  number.onblur = () => number.value = range.value;
  return row;
}
