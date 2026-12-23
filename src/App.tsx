import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { Arranjo } from "./blocos/Arranjo";
import { Amparo, Aviso } from "./blocos/comum";
import { aplicar, AparenciaProvider } from "./estado/aparencia";
import { DuxProvider } from "./estado/useDux";
import { normalizar, type Aparencia } from "./regras/aparencia";
import type { EstadoInicial } from "./tipos";

function App() {
  const [estado, setEstado] = useState<EstadoInicial & { aparencia: Aparencia }>();
  const [erro, setErro] = useState<string>();

  useEffect(() => {
    invoke<EstadoInicial>("estado_inicial").then((lido) => {
      const aparencia = normalizar(lido.aparencia);
      // Antes de haver o que pintar: até aqui a janela está vazia, já no tema certo.
      aplicar(aparencia);
      setEstado({ ...lido, aparencia });
    }, (e) => setErro(String(e)));
  }, []);

  function salvar(arranjo: unknown) {
    invoke("salvar_arranjo", { arranjo }).then(
      () => setErro(undefined),
      (e) => setErro(String(e)),
    );
  }

  // Com o arquivo ilegível, salvar falha com o mesmo texto.
  const avisos = new Set([estado?.erro, erro].filter(Boolean));
  return (
    <main>
      {[...avisos].map((aviso) => <p key={aviso} role="alert">{aviso}</p>)}
      {estado && (
        <Amparo falhou={(e, tentar) => <Aviso titulo="A tela do Dux falhou." erro={e} tentar={tentar} />}>
          <AparenciaProvider salva={estado.aparencia}>
            <DuxProvider responderDepois={estado.responder_depois} ultimaVisita={estado.ultima_visita} emAndamento={estado.em_andamento}>
              <Arranjo salvo={estado.arranjo} aoMudar={salvar} />
            </DuxProvider>
          </AparenciaProvider>
        </Amparo>
      )}
    </main>
  );
}

export default App;
