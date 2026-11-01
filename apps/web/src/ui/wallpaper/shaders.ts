// Fragment shaders for generative live wallpapers.
// Uniforms: r = resolution, t = seconds, m = mouse (0..1), a1/a2 = theme accents.

const HEADER = /* glsl */ `
precision highp float;
uniform vec2 r; uniform float t; uniform vec2 m; uniform vec3 a1; uniform vec3 a2;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 5; i++) { v += a*n(p); p *= 2.02; a *= .5; } return v; }
`;

export const SHADERS = {
  aurora: HEADER + /* glsl */ `
void main(){
  vec2 uv = gl_FragCoord.xy / r;
  vec2 p = uv; p.x *= r.x / r.y;
  p += (m - .5) * .04;
  vec3 col = mix(vec3(.008,.012,.03), vec3(.02,.03,.07), uv.y);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float y = .58 + .12*sin(p.x*1.2 + t*.12 + fi*2.1) + .09*fbm(vec2(p.x*1.4 + t*.04, fi*3.));
    float d = uv.y - y;
    float band = exp(-d*d*(70. - fi*15.));
    float curtain = fbm(vec2(p.x*7. + fi*3., t*.08 + fi)) * smoothstep(-.02, .3, d) * exp(-max(d, 0.)*5.);
    vec3 c = mix(a1, a2, .5 + .5*sin(t*.07 + p.x*.8 + fi*1.3));
    col += c * (band*.5 + curtain*.55);
  }
  vec2 cell = floor(gl_FragCoord.xy / 2.);
  float star = step(.9984, h(cell)) * (.45 + .55*sin(t*2.5 + h(cell + 3.)*40.));
  col += star * .7 * smoothstep(.35, 1., uv.y);
  col += (h(gl_FragCoord.xy + fract(t)) - .5) * .02;
  gl_FragColor = vec4(col, 1.);
}`,

  particles: HEADER + /* glsl */ `
void main(){
  vec2 uv = gl_FragCoord.xy / r;
  vec2 p = (gl_FragCoord.xy - .5*r) / r.y;
  vec3 col = mix(vec3(.01,.01,.025), vec3(.03,.02,.06), length(p)*.8);
  for (int l = 0; l < 4; l++) {
    float fl = float(l);
    float scale = 6. + fl*5.;
    vec2 g = p*scale + vec2(t*(.05 + fl*.02), t*(.12 + fl*.05)) + (m - .5)*(1. + fl);
    vec2 id = floor(g);
    vec2 f = fract(g) - .5;
    float alive = step(.55, h(id + fl*17.));
    vec2 o = vec2(h(id + 1.3), h(id + 7.7)) - .5;
    o += .15*vec2(sin(t*.8 + h(id)*6.), cos(t*.7 + h(id + 2.)*6.));
    float d = length(f - o*.6);
    float glow = (.0035 / (d*d + .002)) * alive / (1. + fl*.8);
    float tw = .6 + .4*sin(t*2. + h(id + 9.)*30.);
    col += mix(a1, a2, h(id + 5.)) * glow * tw * .08;
  }
  col += (h(gl_FragCoord.xy + fract(t)) - .5) * .02;
  gl_FragColor = vec4(col, 1.);
}`,

  waves: HEADER + /* glsl */ `
void main(){
  vec2 uv = gl_FragCoord.xy / r;
  vec3 col = mix(vec3(.01,.012,.03), vec3(.025,.02,.06), uv.y);
  float par = (m.x - .5) * .3;
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float y = .5 + (fi - 3.)*.045
      + .07*sin(uv.x*(2.4 + fi*.3) + t*(.35 + fi*.04) + fi + par)
      + .035*sin(uv.x*6.5 - t*.55 + fi*1.7)
      + .02*fbm(vec2(uv.x*3. + t*.1, fi));
    float d = abs(uv.y - y);
    vec3 c = mix(a1, a2, fi / 6.);
    col += c * (.0022 / (d + .0025)) * .55;
    col += c * smoothstep(.0, -.25, uv.y - y) * .012;
  }
  col += (h(gl_FragCoord.xy + fract(t)) - .5) * .02;
  gl_FragColor = vec4(col, 1.);
}`,
} as const;

export type ShaderName = keyof typeof SHADERS;
