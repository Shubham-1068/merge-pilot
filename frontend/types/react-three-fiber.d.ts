// Type declarations for custom Three.js elements and meshline
import type * as THREE from 'three';

declare global {
  namespace JSX {
    interface IntrinsicElements {
      meshLineGeometry: any;
      meshLineMaterial: any;
    }
  }
}

export {};
