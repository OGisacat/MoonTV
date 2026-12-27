import { useCallback, useEffect, useRef } from 'react';

interface UseLongPressOptions {
  onLongPress: () => void;
  onClick?: () => void;
  longPressDelay?: number;
  moveThreshold?: number;
}

export const useLongPress = ({
  onLongPress,
  onClick,
  longPressDelay = 500,
  moveThreshold = 10,
}: UseLongPressOptions) => {
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);

  const cancel = useCallback(() => {
    if (pressTimer.current !== null) clearTimeout(pressTimer.current);
    pressTimer.current = null;
    start.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  const onTouchStart = (event: React.TouchEvent) => {
    cancel();
    // 交给链接和操作按钮自身处理点击，包括其 SVG 子节点。
    if (
      event.touches.length !== 1 ||
      (event.target as Element).closest('button, a, [data-button]')
    )
      return;

    const touch = event.touches[0];
    start.current = { x: touch.clientX, y: touch.clientY };
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null;
      navigator.vibrate?.(50);
      onLongPress();
    }, longPressDelay);
  };

  const onTouchMove = (event: React.TouchEvent) => {
    if (!start.current) return;
    const touch = event.touches[0];
    if (
      !touch ||
      Math.hypot(
        touch.clientX - start.current.x,
        touch.clientY - start.current.y
      ) > moveThreshold
    )
      cancel();
  };

  const onTouchEnd = (event: React.TouchEvent) => {
    if (!start.current) return;
    // 卡片自行处理短按，避免浏览器随后合成第二次点击。
    event.preventDefault();
    event.stopPropagation();
    const isTap = pressTimer.current !== null;
    cancel();
    if (isTap) onClick?.();
  };

  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: cancel };
};
