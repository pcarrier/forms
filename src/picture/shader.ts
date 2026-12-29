import { signalNames } from "./signals";

// The STORM compiler in pack.stor enforces these limits before emitting GPU code.
export const maxOps = 160, maxDepth = 16, maxSteps = 512;
const musicSize = signalNames.length / 4;

export const vertex = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID == 1 ? 2 : 0, gl_VertexID == 2 ? 2 : 0);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

// The body consists only of compiler templates and bounded indices.
// Keep literals, including slider values, outside the shader source.
export function fragment(body: string, concert = false) {
  const music = concert ? `uniform vec4 music[${musicSize}];\n` : "";
  return `#version 300 es
precision highp float;
uniform vec2 stream[${maxOps}];
uniform vec2 size;
uniform float time;
${music}out vec4 color;

void main() {
  vec2 point = (2.0 * gl_FragCoord.xy - size) / size.y;
  float tmp, ${Array.from({ length: maxDepth }, (_, i) => "s" + i + " = 0.0").join(", ")};
${body}
  color = vec4(s0, s1, s2, 1.0);
}`;
}

// WebGPU fragment positions start at the top left. Flip Y once so that
// Form and GLSL share the same coordinates, including in non-square frames.
export function wgsl(body: string, concert = false) {
  const inputs = concert ? `struct Frame { params: vec4f, music: array<vec4f, ${musicSize}> }
@group(0) @binding(0) var<uniform> frame: Frame;`
    : "@group(0) @binding(0) var<uniform> params: vec4f;";
  const music = concert ? "let params = frame.params;\n  let music = frame.music;\n  " : "";
  return `${inputs}
@group(0) @binding(1) var<uniform> stream: array<vec4f, ${maxOps}>;

@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

@fragment fn fragment(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  ${music}let size = params.xy;
  let time = params.z;
  let point = (2.0 * pixel.xy - size) * vec2f(1.0, -1.0) / size.y;
  var tmp: f32;
  ${Array.from({ length: maxDepth }, (_, i) => "var s" + i + ": f32;").join(" ")}
${body}
  return vec4f(s0, s1, s2, 1.0);
}`;
}
