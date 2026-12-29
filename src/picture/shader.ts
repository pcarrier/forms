// Edits change the instruction buffer. The fragment program stays the same.
export const maxOps = 160, maxDepth = 16, maxSteps = 512;

export const vertex = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID == 1 ? 2 : 0, gl_VertexID == 2 ? 2 : 0);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

export const fragment = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 stream[${maxOps}];
uniform int count;
uniform vec2 size;
uniform float time;
out vec4 color;

void main() {
  // readPixels returns the first row at y=0, just like ImageData.
  vec2 point = (gl_FragCoord.xy * 2.0 - size) * (0.75 / size.y);
  float stack[${maxDepth}];
  ivec2 frames[${maxDepth}];
  int sp = 0, depth = 0, pc = 0, end = count;
  // Transparent pixels signal a fault. Retry the frame in the full VM.
  color = vec4(0.0);
  for (int step = 0; step < ${maxSteps}; ++step) {
    if (pc == end) {
      if (depth == 0) {
        color = vec4(stack[0], stack[1], stack[2], 1.0);
        return;
      }
      --depth;
      pc = frames[depth].x;
      end = frames[depth].y;
      continue;
    }
    vec2 op = stream[pc++];
    float tmp;
    switch (int(op.x)) {
      case -48: // F64 narrowed to float
      case -3: stack[sp++] = op.y; break; // Bool
      case -11: // A quotation is a reference to its header in the stream.
        stack[sp++] = float(pc - 1);
        pc += int(op.y);
        break;
      case 1: break;
      case 2:  // eval
      case 39: // if
      case 40: { // when
        int body = int(stack[--sp]);
        if (op.x != 2.0) {
          int yes = op.x == 39.0 ? int(stack[--sp]) : body;
          float test = stack[--sp];
          if (test >= 2.0) return;
          if (test >= 1.0) body = yes;
          else if (op.x == 40.0) break;
        }
        frames[depth++] = ivec2(pc, end);
        pc = body + 1;
        end = pc + int(stream[body].y);
        break;
      }
      case 36:  stack[sp] = stack[sp-1]; ++sp; break; // dup
      case 37:  stack[sp] = stack[sp-2]; ++sp; break; // over
      case 38:  stack[sp] = stack[sp-3]; ++sp; break; // over2
      case 48:  --sp; break; // drop
      case 50: // rot
        tmp = stack[sp-3];
        stack[sp-3] = stack[sp-2];
        stack[sp-2] = stack[sp-1];
        stack[sp-1] = tmp;
        break;
      case 51: // swap
        tmp = stack[sp-2];
        stack[sp-2] = stack[sp-1];
        stack[sp-1] = tmp;
        break;
      case 64: --sp; stack[sp-1] += stack[sp]; break;
      case 65: --sp; stack[sp-1] -= stack[sp]; break;
      case 66: --sp; stack[sp-1] *= stack[sp]; break;
      case 67:
        --sp;
        if (stack[sp] == 0.0) return;
        stack[sp-1] /= stack[sp];
        break;
      case 72: --sp; stack[sp-1] = float(stack[sp-1] < stack[sp]); break;
      case 73: --sp; stack[sp-1] = float(stack[sp-1] > stack[sp]); break;
      case 74: --sp; stack[sp-1] = float(stack[sp-1] == stack[sp]); break;
      case 75: --sp; stack[sp-1] = float(stack[sp-1] <= stack[sp]); break;
      case 76: --sp; stack[sp-1] = float(stack[sp-1] >= stack[sp]); break;
      case 77: --sp; stack[sp-1] = min(stack[sp-1], stack[sp]); break;
      case 78: --sp; stack[sp-1] = max(stack[sp-1], stack[sp]); break;
      case 79: stack[sp-1] = 1.0 - stack[sp-1]; break;
      case 128: stack[sp++] = point.x; break;
      case 129: stack[sp++] = point.y; break;
      case 130: stack[sp++] = time; break;
      case 131: stack[sp-1] = sin(stack[sp-1]); break;
      case 132: stack[sp-1] = cos(stack[sp-1]); break;
      case 133:
        --sp;
        // Odd widths sample the vertical axis, where GLSL atan(y, x) is undefined.
        stack[sp-1] = stack[sp] == 0.0 ? sign(stack[sp-1]) * 1.570796327
                                       : atan(stack[sp-1], stack[sp]);
        break;
      case 134:
        if (stack[sp-1] < 0.0) return;
        stack[sp-1] = sqrt(stack[sp-1]); break;
      case 135: stack[sp-1] = abs(stack[sp-1]); break;
      case 136: stack[sp-1] = floor(stack[sp-1]); break;
      case 137:
        if (stack[sp-1] <= 0.0) return;
        stack[sp-1] = log(stack[sp-1]); break;
      default: return;
    }
    if (sp > 0 && (isinf(stack[sp-1]) || isnan(stack[sp-1]))) return;
  }
}`;
