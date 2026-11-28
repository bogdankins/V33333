import * as THREE from 'three';

export interface HeightFogUniforms {
  uHeightFogDensity: { value: number };
  uHeightFogFalloff: { value: number };
  uHeightFogBaseY: { value: number };
}

export interface WindUniforms {
  uTime: { value: number };
  uWindPhase: { value: number };
  uWindDir: { value: THREE.Vector2 };
  uWindStrength: { value: number };
  uWindSpeed: { value: number };
}

export interface SnowSparkleUniforms {
  uSparkleLightDir: { value: THREE.Vector3 };
  uSparkleStrength: { value: number };
  uSparkleWarmth: { value: number };
}

export interface SharedWinterShaderUniforms {
  heightFog: HeightFogUniforms;
  wind: WindUniforms;
  sparkle: SnowSparkleUniforms;
}

export function createSharedWinterShaderUniforms(): SharedWinterShaderUniforms {
  return {
    heightFog: {
      uHeightFogDensity: { value: 0.0065 },
      uHeightFogFalloff: { value: 0.08 },
      uHeightFogBaseY: { value: -0.65 },
    },
    wind: {
      uTime: { value: 0 },
      uWindPhase: { value: 0 },
      uWindDir: { value: new THREE.Vector2(0.8, 0.6).normalize() },
      uWindStrength: { value: 0.42 },
      uWindSpeed: { value: 1.45 },
    },
    sparkle: {
      uSparkleLightDir: { value: new THREE.Vector3(0.7, 0.36, 0.45).normalize() },
      uSparkleStrength: { value: 1.0 },
      uSparkleWarmth: { value: 0.85 },
    },
  };
}

/**
 * Injects Exponential Height Fog into a Three.js built-in material shader during `onBeforeCompile`.
 * Pools mist naturally in low valleys & lake basins during clear weather (`falloff ~ 0.08`)
 * and expands into a dense enveloping whiteout veil in blizzards (`falloff ~ 0.01`, `density ~ 0.065`).
 * Works identically for both regular Mesh and InstancedMesh.
 */
export function injectHeightFogIntoShader(
  shader: THREE.WebGLProgramParametersWithUniforms,
  heightFog: HeightFogUniforms
): void {
  shader.uniforms.uHeightFogDensity = heightFog.uHeightFogDensity;
  shader.uniforms.uHeightFogFalloff = heightFog.uHeightFogFalloff;
  shader.uniforms.uHeightFogBaseY = heightFog.uHeightFogBaseY;

  shader.vertexShader =
    `varying vec3 vHeightFogWorldPos;\n` +
    shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
       vec4 hfLocalPos = vec4( transformed, 1.0 );
       #ifdef USE_INSTANCING
         hfLocalPos = instanceMatrix * hfLocalPos;
       #endif
       vHeightFogWorldPos = ( modelMatrix * hfLocalPos ).xyz;`
    );

  shader.fragmentShader =
    `uniform float uHeightFogDensity;
     uniform float uHeightFogFalloff;
     uniform float uHeightFogBaseY;
     varying vec3 vHeightFogWorldPos;\n` +
    shader.fragmentShader.replace(
      '#include <fog_fragment>',
      `#ifdef USE_FOG
         float hfDist = length( vHeightFogWorldPos - cameraPosition );
         float hfHeightAboveBase = max( 0.0, vHeightFogWorldPos.y - uHeightFogBaseY );
         float hfHeightAtten = exp( -hfHeightAboveBase * uHeightFogFalloff );
         float hfOptical = uHeightFogDensity * hfDist * mix( 0.35, 1.0, hfHeightAtten );
         float hfFactor = 1.0 - exp( -( hfOptical * hfOptical * 0.42 + hfOptical * 0.85 ) );
         hfFactor = clamp( hfFactor, 0.0, 1.0 );
         gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, hfFactor );
       #endif`
    );
}

/**
 * Attaches Exponential Height Fog to any standard/lambert material with a unique `customProgramCacheKey`.
 */
export function applyHeightFogToMaterial(
  mat: THREE.Material,
  heightFog: HeightFogUniforms,
  cacheKey: string
): void {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    injectHeightFogIntoShader(shader, heightFog);
  };
}
