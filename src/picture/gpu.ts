import type { VM } from "../../wat/runtime.js";
import { unpack } from "../sap";
import { vertex, fragment, maxOps, maxDepth, maxSteps } from "./shader";

export type Instruction = [number, number];

// A stack slot is a scalar kind or the address of a literal quotation.
// Check both paths so no pixel can underflow, overflow or jump to a
// computed address. At a join the same kinds must occupy the same slots.
type Slot = "float" | "bool" | number;
export function validate(ops: Instruction[]) {
  if (ops.length > maxOps) return false;
  let budget = maxSteps;
  function check(start: number, end: number, stack: Slot[], depth: number): boolean {
    if (depth > maxDepth || --budget < 0) return false; // return from this block
    for (let pc = start; pc < end; pc++) {
      if (--budget < 0) return false;
      const [op, value] = ops[pc];
      const n = stack.length;
      switch (op) {
        case -48:
          if (!Number.isFinite(Math.fround(value))) return false;
          stack.push("float");
          break;
        case -3:
          if (value !== 0 && value !== 1) return false;
          stack.push("bool");
          break;
        case -11:
          if (!Number.isInteger(value) || value < 0 || pc + value >= end) return false;
          stack.push(pc);
          pc += value;
          break;
        case 1: break;
        case 2: case 39: case 40: {
          const no = op === 39 ? stack.pop() : undefined;
          const yes = stack.pop();
          if (typeof yes !== "number") return false;
          if (op !== 2 && (!stack.length || typeof stack.pop() === "number")) return false;
          const other = stack.slice();
          if (!check(yes + 1, yes + 1 + ops[yes][1], stack, depth + 1)) return false;
          if (op === 2) break;
          if (op === 39 && (typeof no !== "number" ||
            !check(no + 1, no + 1 + ops[no][1], other, depth + 1))) return false;
          if (stack.length !== other.length || stack.some((v, i) => v !== other[i])) return false;
          break;
        }
        case 36: case 37: case 38: {
          const offset = op === 36 ? 1 : op === 37 ? 2 : 3;
          if (n < offset) return false;
          stack.push(stack[n - offset]);
          break;
        }
        case 48: if (!n) return false; stack.pop(); break;
        case 50: case 51: {
          const offset = op === 50 ? 3 : 2;
          if (n < offset) return false;
          stack.push(stack.splice(n - offset, 1)[0]);
          break;
        }
        case 64: case 65: case 66: case 67: case 133:
          if (stack.pop() !== "float" || stack[n - 2] !== "float") return false;
          break;
        case 72: case 73: case 74: case 75: case 76: {
          const b = stack.pop(), a = stack.pop();
          if (a !== b || !(a === "float" || (op === 74 && a === "bool"))) return false;
          stack.push("bool");
          break;
        }
        case 77: case 78:
          if (stack.pop() !== "bool" || stack[n - 2] !== "bool") return false;
          break;
        case 79: if (stack[n - 1] !== "bool") return false; break;
        case 128: case 129: case 130: stack.push("float"); break;
        case 131: case 132: case 134: case 135: case 136: case 137:
          if (stack[n - 1] !== "float") return false;
          break;
        default: return false;
      }
      if (stack.length > maxDepth) return false;
    }
    return true;
  }
  const stack: Slot[] = [];
  return check(0, ops.length, stack, 0) && stack.length === 3 && stack.every(v => v === "float");
}

export function pack(vm: VM, compiler: string, code: string) {
  vm.init();
  vm.recv(0, 0, compiler);
  const [status, , stack] = JSON.parse(vm.runJSON("pack", JSON.stringify({ code }), 500_000)!);
  if (status[1] !== "HALT" || stack.length !== 2) return;
  const ops = unpack(stack[1]) as Instruction[];
  if (validate(ops)) return ops;
}

export function renderer() {
  const canvas = new OffscreenCanvas(640, 480);
  const gl = canvas.getContext("webgl2", { antialias: false, depth: false });
  if (!gl) return;
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader)!);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program)!);
  gl.useProgram(program);
  gl.disable(gl.DITHER);
  const uniform = (key: string) => gl.getUniformLocation(program, key);
  const stream = uniform("stream[0]"), count = uniform("count"), size = uniform("size"), clock = uniform("time");
  let previous: Instruction[] | undefined;
  return (ops: Instruction[], width: number, time: number) => {
    const height = width * 3 / 4;
    gl.viewport(0, 0, width, height);
    if (previous !== ops) {
      gl.uniform2fv(stream, ops.flat());
      gl.uniform1i(count, ops.length);
      previous = ops;
    }
    gl.uniform2f(size, width, height);
    gl.uniform1f(clock, time / 1000);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const bytes = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) return;
    for (let i = 3; i < bytes.length; i += 4) if (!bytes[i]) return;
    return new Uint8ClampedArray(bytes.buffer);
  };
}
