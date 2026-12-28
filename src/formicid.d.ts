interface Formicid {
  cwrap(
    name: string,
    result: "string" | null,
    args: ("number" | "string")[]
  ): (...args: (number | string)[]) => string | null;
}

export default function Module(): Promise<Formicid>;
