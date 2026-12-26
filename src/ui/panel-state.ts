export const panelState = Symbol('Clefbound panel')
export interface PanelState {
  readonly visible: boolean
  finish(): void
}
