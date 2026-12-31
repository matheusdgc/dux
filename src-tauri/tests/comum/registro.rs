/// O que os processos do `falso_hc.py` receberam, na ordem. Cada um escreve num arquivo só dele: no Windows, dois no mesmo
/// perdem linhas.
#[allow(dead_code)]
pub fn ler_registro(pasta: &std::path::Path) -> Vec<String> {
    let mut linhas = Vec::new();
    for arquivo in std::fs::read_dir(pasta).into_iter().flatten().flatten() {
        let texto = std::fs::read_to_string(arquivo.path()).unwrap_or_default();
        // A última pode estar pela metade.
        for linha in texto
            .split_inclusive('\n')
            .filter_map(|l| l.strip_suffix('\n'))
        {
            let (quando, linha) = linha.trim_end_matches('\r').split_once(' ').unwrap();
            linhas.push((quando.parse::<u64>().unwrap(), linha.to_owned()));
        }
    }
    linhas.sort_by_key(|(quando, _)| *quando);
    linhas.into_iter().map(|(_, linha)| linha).collect()
}
