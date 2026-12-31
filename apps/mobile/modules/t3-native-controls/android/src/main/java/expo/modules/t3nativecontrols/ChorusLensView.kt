package expo.modules.t3nativecontrols

import android.content.Context
import android.graphics.RenderEffect
import android.graphics.RuntimeShader
import android.os.Build
import androidx.annotation.RequiresApi
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

// Only the backdrop is a child of this view. Text and hit targets stay outside the effect.
class ChorusLensView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val lens by lazy { Lens() }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (Build.VERSION.SDK_INT >= 33 && w > 0 && h > 0) {
      setRenderEffect(lens.effect(w.toFloat(), h.toFloat(), resources.displayMetrics.density))
    }
  }

  @RequiresApi(33)
  private class Lens {
    private val shader = RuntimeShader("""
      uniform shader backdrop;
      uniform float2 size;
      uniform float radius;
      half4 main(float2 xy) {
        float2 p = xy - size * 0.5;
        float2 edge = max(abs(p) - size * 0.5 + radius, 0.0);
        float width = length(edge);
        float weight = smoothstep(0.4 * radius, radius, width);
        float2 inward = -sign(p) * edge / max(width, 0.001);
        return backdrop.eval(xy + inward * (radius * 0.32 * weight * weight));
      }
    """)

    fun effect(width: Float, height: Float, density: Float): RenderEffect {
      shader.setFloatUniform("size", width, height)
      shader.setFloatUniform("radius", minOf(24f * density, width / 2f, height / 2f))
      return RenderEffect.createRuntimeShaderEffect(shader, "backdrop")
    }
  }
}
