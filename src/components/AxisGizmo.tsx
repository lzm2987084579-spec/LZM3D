import { useEffect, useRef } from 'react';
import * as THREE from 'three';

export type SnapViewDirection = 'quarter' | 'front' | 'side' | 'back' | 'top';

interface AxisGizmoProps {
  /** 从视口同步读取当前相机世界矩阵的四元数引用 */
  cameraQuatRef: React.MutableRefObject<THREE.Quaternion>;
  isDarkUi: boolean;
  onSnapView: (dir: SnapViewDirection) => void;
}

/**
 * 右下角交互式 3D XYZ 方向球（复刻 Resonance Studio 右下角圆润毛玻璃坐标轴指示器）
 * 使用独立轻量 2D Canvas 实时投影相机逆旋转后的三轴向量，零 React 重绘开销。
 */
export const AxisGizmo: React.FC<AxisGizmoProps> = ({ cameraQuatRef, isDarkUi, onSnapView }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    const invQuat = new THREE.Quaternion();
    const axes = [
      { label: 'X', vec: new THREE.Vector3(1, 0, 0), color: '#ef4444', snap: 'side' as SnapViewDirection },
      { label: 'Y', vec: new THREE.Vector3(0, 1, 0), color: '#22c55e', snap: 'top' as SnapViewDirection },
      { label: 'Z', vec: new THREE.Vector3(0, 0, 1), color: '#3b82f6', snap: 'front' as SnapViewDirection },
    ];
    const projected = axes.map((a) => ({ ...a, p: new THREE.Vector3() }));

    const renderGizmo = () => {
      raf = requestAnimationFrame(renderGizmo);
      const dpr = window.devicePixelRatio || 1;
      const size = 62;
      if (canvas.width !== size * dpr) {
        canvas.width = size * dpr;
        canvas.height = size * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      invQuat.copy(cameraQuatRef.current).invert();
      const cx = size / 2;
      const cy = size / 2;
      const radius = 19;

      for (const item of projected) {
        item.p.copy(item.vec).applyQuaternion(invQuat);
      }
      // 按 Z 深度从后往前绘制，保证前后遮挡真实自然
      projected.sort((a, b) => a.p.z - b.p.z);

      for (const item of projected) {
        const ex = cx + item.p.x * radius;
        const ey = cy - item.p.y * radius;

        // 负半轴淡化小圆点
        const nx = cx - item.p.x * (radius * 0.72);
        const ny = cy + item.p.y * (radius * 0.72);
        ctx.beginPath();
        ctx.arc(nx, ny, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = isDarkUi ? 'rgba(255,255,255,0.18)' : 'rgba(15,23,42,0.16)';
        ctx.fill();

        // 正半轴连线
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(ex, ey);
        ctx.strokeStyle = item.color;
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.stroke();

        // 正半轴圆头与轴名
        ctx.beginPath();
        ctx.arc(ex, ey, 5.8, 0, Math.PI * 2);
        ctx.fillStyle = item.color;
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 8px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(item.label, ex, ey + 0.4);
      }

      // 中心支点
      ctx.beginPath();
      ctx.arc(cx, cy, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = isDarkUi ? '#e2e8f0' : '#334155';
      ctx.fill();

      ctx.restore();
    };

    renderGizmo();
    return () => cancelAnimationFrame(raf);
  }, [cameraQuatRef, isDarkUi]);

  return (
    <button
      onClick={() => onSnapView('quarter')}
      title="点击重置黄金视角 (快捷键 R)"
      className={`w-[62px] h-[62px] rounded-full flex items-center justify-center cursor-pointer transition-transform hover:scale-105 active:scale-95 ${
        isDarkUi
          ? 'bg-[#161922]/86 border border-white/12 shadow-[0_8px_28px_rgba(0,0,0,0.45)]'
          : 'bg-white/90 border border-slate-900/10 shadow-[0_8px_24px_rgba(15,23,42,0.12)]'
      } backdrop-blur-xl`}
    >
      <canvas ref={canvasRef} className="w-[62px] h-[62px] pointer-events-none" />
    </button>
  );
};
