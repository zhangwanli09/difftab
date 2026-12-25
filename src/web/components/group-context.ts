import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import { activeGroup, type EditorGroup } from '../state/editors';

export const GroupContext = createContext<EditorGroup | null>(null);

export function useGroup(): EditorGroup {
  return useContext(GroupContext) ?? activeGroup.value;
}
