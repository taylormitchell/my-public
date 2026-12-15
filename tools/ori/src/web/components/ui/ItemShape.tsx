import { itemState } from "../../../client/view";
import { itemEmoji, type OriItem } from "../../../client/types";
import { itemIcon } from "../../lib/item-icon";
import { Icon, type IconName } from "./Icon";
import { LinkStateShape } from "./LinkStateShape";
import { TodoStateShape } from "./TodoStateShape";

/** The icon a row gives an item on a page, without its controls: a todo's state shape, a session link's signal, else its type icon. Every list that names items uses it. */
export function ItemShape({ item, size = 16 }: { item: OriItem; size?: number }) {
  const { todo, signal } = itemState(item);
  if (todo) return <TodoStateShape state={todo.display} agent={todo.agent} mark={todo.mark} size={size} />;
  return signal ? <LinkStateShape signal={signal} size={size} /> : <TypeIcon item={item} name={itemIcon(item)} size={size} />;
}

/** An item's type icon, or the emoji its metadata sets in its place. */
export function TypeIcon({ item, name, size }: { item: OriItem; name: IconName; size: number }) {
  const emoji = itemEmoji(item);
  return emoji ? <span className="item-emoji" style={{ fontSize: size * 0.9 }}>{emoji}</span> : <Icon name={name} size={size} />;
}
