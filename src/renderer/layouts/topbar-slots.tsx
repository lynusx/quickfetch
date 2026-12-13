import { createContext, useContext } from 'react'

export interface TopbarSlots {
  left: HTMLDivElement | null
  center: HTMLDivElement | null
  right: HTMLDivElement | null
}

const EMPTY_SLOTS: TopbarSlots = {
  left: null,
  center: null,
  right: null,
}

export const TopbarSlotsContext = createContext<TopbarSlots>(EMPTY_SLOTS)

export const useTopbarSlots = (): TopbarSlots => useContext(TopbarSlotsContext)
