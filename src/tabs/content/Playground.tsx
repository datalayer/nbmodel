import { useState, useEffect } from 'react';
import { LuminoBox } from '@datalayer/jupyter-react';
import { PlaygroundWidget } from './../../jupyterlab/doc/widget';
import { NbModelProps } from '../../NbModel';

const Playground = (props: NbModelProps) => {
  const { adapter } = props;
  const [doc, setDoc] = useState<PlaygroundWidget>();
  useEffect(() => {
    if (adapter) {
      const createPanel = async () => {
        const jupyterLab = adapter.jupyterLab;
        await jupyterLab.commands.execute('apputils:reset');
        const doc = await jupyterLab.commands.execute('docmanager:open', { 
          path: "RTC:index.example",
        }) as PlaygroundWidget;
        setDoc(doc);
      }
      createPanel().catch(console.error);
    }
  }, [adapter]);
  return (
    <>
      { doc && <LuminoBox>{doc}</LuminoBox> }
    </>
  )
}

export default Playground;
