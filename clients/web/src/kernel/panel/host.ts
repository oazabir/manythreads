import { createContext, useContext } from 'react';

/** True under the shell, which draws the right panel. A screen without it (a guest's call page, a test that draws one row) keeps plain links. */
export const PanelHostContext = createContext(false);
export const usePanelHost = (): boolean => useContext(PanelHostContext);
