// The STORM compiler in pack.stor enforces these limits before emitting GLSL.
export const maxOps = 160, maxDepth = 16, maxSteps = 512;

export const vertex = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID == 1 ? 2 : 0, gl_VertexID == 2 ? 2 : 0);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

// An occlusion query around this pass reports whether any pixel faulted.
export const faults = `#version 300 es
precision highp float;
uniform sampler2D frame;
out vec4 color;
void main() {
  if (texelFetch(frame, ivec2(gl_FragCoord.xy), 0).a > 0.0) discard;
  color = vec4(0.0);
}`;

// The body consists only of compiler templates and bounded indices.
// Keep literals, including slider values, outside the shader source.
export function fragment(body: string) {
  return `#version 300 es
precision highp float;
uniform vec2 stream[${maxOps}];
uniform vec2 size;
uniform float time;
out vec4 color;

void main() {
  vec2 point = (gl_FragCoord.xy * 2.0 - size) * (0.75 / size.y);
  float tmp, ${Array.from({ length: maxDepth }, (_, i) => "s" + i + " = 0.0").join(", ")};
  color = vec4(0.0);
${body}
  color = vec4(s0, s1, s2, 1.0);
}`;
}
