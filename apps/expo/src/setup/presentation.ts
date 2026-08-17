// F1-01：本 JS 会话只自动弹出一次设置。wipe 不得复位，避免清数据后立刻再挡今日。
let presented = false;

export function consumeSetupPresentation(): boolean {
  if (presented) return false;
  presented = true;
  return true;
}

export function resetSetupPresentationForTests(): void {
  presented = false;
}
