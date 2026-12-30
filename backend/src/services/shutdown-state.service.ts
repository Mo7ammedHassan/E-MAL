let isShuttingDown = false;

export function getIsShuttingDown(): boolean {
  return isShuttingDown;
}

export function setIsShuttingDown(value: boolean): void {
  isShuttingDown = value;
}
