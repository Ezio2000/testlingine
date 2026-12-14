// 事件列表：sim 里发生了什么，供 game 和 view 读取。
// 事件只追加；由驱动 sim 的一方（装配代码）在读完之后调用 clearEvents() 清空。
//
// 事件有两个来源：
//   - 规律用 ctx.emit() 发出的。规律不知道物体，所以这类事件只带点编号，object 为 -1。
//   - sim 自己发出的：物体生成、点被移除、物体被移除、物体拆开。见下面的常量。
//
// 一次移除里的顺序固定：先是每个点的 POINT_REMOVED（点编号升序），
// 再是 OBJECT_REMOVED（物体编号升序），最后是 OBJECT_SPLIT（新物体编号升序）。

/** 点被移除。object 是它当时所属的物体，point 是点编号。移除整个物体时，它的每个点各发一条。 */
export const POINT_REMOVED = 'point-removed';

/** 物体被移除（它的点一个都不剩了）。object 是物体编号。命令移除和规律把点删光都会发。 */
export const OBJECT_REMOVED = 'object-removed';

/**
 * 物体断开后拆出了一个新物体，每个新物体发一条。
 * object 是新物体，other 是原物体，point 是新物体里编号最小的点。
 */
export const OBJECT_SPLIT = 'object-split';

/** spawn 命令执行成功。points 独立于物体当前的点表。 */
export const OBJECT_SPAWNED = 'object-spawned';

/** 订阅的永久效果已提交。point 为来源，other 为目标，modifier 为规律名。 */
export const MODIFIER_APPLIED = 'modifier-applied';

export interface SimEvent {
  readonly modifier?: string;
  /** spawn 命令的关联编号与生成时的部位快照（按描述顺序）。 */
  readonly requestId?: number;
  /** 可选的宿主标记，原样随生成回执返回并保存在命令日志中。 */
  readonly label?: string;
  readonly points?: readonly number[];
  /** 移除时的世界坐标。点取形状中心，物体取刚体原点。 */
  readonly position?: readonly [number, number, number];
  /** 发生时已经走完的物理步数 */
  readonly tick: number;
  /** 事件种类。规律发出的由规律自己定义；sim 发出的见上面的常量。 */
  readonly kind: string;
  /** 相关的物体编号，没有则为 -1 */
  readonly object: number;
  /** 相关的点编号，没有则为 -1 */
  readonly point: number;
  /** 另一个相关的编号，含义由事件种类决定（规律发出的事件里通常是另一个点），没有则为 -1 */
  readonly other: number;
  /** 附带的数值，含义由事件种类决定 */
  readonly value: number;
}

export type EventList = SimEvent[];

export function createEventList(): EventList {
  return [];
}

export function pushEvent(list: EventList, event: SimEvent): void {
  list.push(event);
}

export function clearEventList(list: EventList): void {
  list.length = 0;
}
