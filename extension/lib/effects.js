import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';

const GLASS_DECLARATIONS = `
uniform vec2 size;
uniform float radius;
uniform float rim;
uniform float inset;
`;

/**
 * GNOME draws effects into a picture a few pixels larger than the actor, so
 * the glass is drawn this far inside it to keep its edge from being cut off.
 */
export const GLASS_INSET = 4;

// Signed distance to a rounded rectangle: negative inside, positive outside.
const GLASS_CODE = `
vec2 point = cogl_tex_coord_in[0].xy * size;
vec2 corner = abs(point - size * 0.5) - (size * 0.5 - vec2(inset + radius));
float dist = length(max(corner, 0.0)) + min(max(corner.x, corner.y), 0.0) - radius;
float light = mix(0.34, 0.10, smoothstep(0.0, 1.0, point.y / size.y));
float edge = smoothstep(-rim - 0.75, -rim + 0.25, dist);
cogl_color_out.rgb += (vec3(cogl_color_out.a) - cogl_color_out.rgb) * edge * light;
cogl_color_out *= clamp(0.5 - dist, 0.0, 1.0);
`;

/** Rounds the corners of an actor and lights its rim like a pane of glass. */
export const GlassEffect = GObject.registerClass({
    GTypeName: 'DesktopLyricsGlassEffect',
}, class GlassEffect extends Shell.GLSLEffect {
    vfunc_build_pipeline() {
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, GLASS_DECLARATIONS, GLASS_CODE, false);
    }

    update(width, height, radius, scale) {
        this.set_uniform_float(this.get_uniform_location('size'), 2, [width, height]);
        this.set_uniform_float(this.get_uniform_location('radius'), 1,
            [Math.min(radius, width / 2, height / 2)]);
        this.set_uniform_float(this.get_uniform_location('rim'), 1, [scale]);
        this.set_uniform_float(this.get_uniform_location('inset'), 1, [GLASS_INSET * scale]);
        this.queue_repaint();
    }
});

const VIBRANCY_DECLARATIONS = `
float grain(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453123);
}
`;

// Stronger colors, and bright areas held back so white text is always readable.
// A little grain gives the frosted texture and hides color banding.
const VIBRANCY_CODE = `
vec3 color = cogl_color_out.rgb;
float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
color = max(mix(vec3(luma), color, 1.6), 0.0) / (1.0 + 1.5 * luma);
color += (grain(cogl_tex_coord_in[0].xy) - 0.5) * 0.022;
cogl_color_out.rgb = clamp(color, 0.0, 1.0) * cogl_color_out.a;
`;

/** Makes the blurred backdrop look like tinted glass. */
export const VibrancyEffect = GObject.registerClass({
    GTypeName: 'DesktopLyricsVibrancyEffect',
}, class VibrancyEffect extends Shell.GLSLEffect {
    vfunc_build_pipeline() {
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, VIBRANCY_DECLARATIONS, VIBRANCY_CODE, false);
    }
});

const FADE_DECLARATIONS = `
uniform float top;
uniform float bottom;
`;

const FADE_CODE = `
float y = cogl_tex_coord_in[0].y;
cogl_color_out *= smoothstep(0.0, top, y) * smoothstep(0.0, bottom, 1.0 - y);
`;

/** Fades an actor out towards its top and bottom edges. */
export const EdgeFadeEffect = GObject.registerClass({
    GTypeName: 'DesktopLyricsEdgeFadeEffect',
}, class EdgeFadeEffect extends Shell.GLSLEffect {
    vfunc_build_pipeline() {
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, FADE_DECLARATIONS, FADE_CODE, false);
    }

    /** `top` and `bottom` are fractions of the height. */
    update(top, bottom) {
        this.set_uniform_float(this.get_uniform_location('top'), 1, [Math.max(top, 0.001)]);
        this.set_uniform_float(this.get_uniform_location('bottom'), 1, [Math.max(bottom, 0.001)]);
        this.queue_repaint();
    }
});

const SWEEP_DECLARATIONS = `
uniform vec2 size;
uniform vec2 row;
uniform float head;
uniform float direction;
uniform float softness;
uniform float dim;
uniform float halo;
`;

// Rows above the one being sung are lit, rows below are not. In between, light
// follows the singer. The faint pixels around the letters are their halo, which
// is strongest at the word being sung and dies down behind it.
const SWEEP_CODE = `
vec2 point = cogl_tex_coord_in[0].xy * size;
float ahead = (head - point.x) * direction;
float lit = smoothstep(-0.5, 0.5, ahead / softness);
float near = exp(-max(ahead, 0.0) / (softness * 5.0));
if (point.y < row.x) {
    lit = 1.0;
    near = 0.0;
} else if (point.y > row.y) {
    lit = 0.0;
    near = 0.0;
}
// Fade the halo at the edges of its row, where it would end in a hard line.
float blend = softness * 0.35;
near *= smoothstep(row.x - 1.0, row.x + blend, point.y);
float glow = mix(0.25, 1.0, near) * lit * (1.0 - smoothstep(row.y - blend, row.y, point.y));
float faint = 1.0 - smoothstep(0.45, 0.8, cogl_color_out.a);
cogl_color_out *= mix(dim, 1.0, lit) * mix(1.0, glow, faint * halo);
`;

/** Lights up a line of text as it is sung. */
export const SweepEffect = GObject.registerClass({
    GTypeName: 'DesktopLyricsSweepEffect',
    Properties: {
        // Brightness of the part not sung yet. A property, so it can be animated.
        'dim': GObject.ParamSpec.float('dim', null, null, GObject.ParamFlags.READWRITE, 0, 1, 1),
    },
}, class SweepEffect extends Shell.GLSLEffect {
    vfunc_build_pipeline() {
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, SWEEP_DECLARATIONS, SWEEP_CODE, false);
    }

    _set(name, ...values) {
        this.set_uniform_float(this.get_uniform_location(name), values.length, values);
    }

    get dim() {
        return this._dim ?? 1;
    }

    set dim(value) {
        this._dim = value;
        this._set('dim', value);
        this.queue_repaint();
        this.notify('dim');
    }

    setup(width, height, softness, halo) {
        this._set('size', width, height);
        this._set('softness', softness);
        this._set('halo', halo ? 1 : 0);
    }

    /** Light everything before `head` on the row between `top` and `bottom`. */
    light(top, bottom, head, direction) {
        this._set('row', top, bottom);
        this._set('head', head);
        this._set('direction', direction);
        this.queue_repaint();
    }
});
