# Instala o Dux Herdr (o time de agentes do Herdr: mods, scripts e templates) nesta máquina.
# Vem do repositório matheusdgc/dux: git clone, depois este script.
# Na primeira vez, rode com o Herdr FECHADO:  powershell -ExecutionPolicy Bypass -File .\instalar.ps1
# Depois disso, atualize pelo botão Atualizar do painel, ou com `herdr-atualizar` no Git Bash.
# Arquivo que você mudou fica como está; a versão nova vai ao lado, como <nome>.novo.
# Tudo o que for substituído vai antes para ~\herdr-backup-<data>.
# Na primeira vez, abre no fim o menu de configuração (configurar.ps1): telas, painel, agentes, modelos e APIs.
#   -SemPerguntas  instala com o padrão, sem o menu    -Respostas <arquivo>  responde o menu por arquivo
#   -Configurar    abre o menu também numa reinstalação
param([switch]$SemPerguntas, [string]$Respostas, [switch]$Configurar)
$ErrorActionPreference = "Stop"
$src = $PSScriptRoot
$bin = Join-Path $HOME ".local\bin"
$core = Join-Path $env:APPDATA "herdr-core"
$app = Join-Path $HOME ".config\herdr-app"
$primeira = -not ((Test-Path (Join-Path $core "dux-herdr-instalacao.json")) -or (Test-Path (Join-Path $core "goat-herdr-instalacao.json")))   # goat-: instalação de antes do Dux Herdr

Write-Host "1/4 Conferindo o que precisa estar instalado"
$faltam = @()
foreach ($cmd in "herdr-app", "hc", "python", "git", "claude") {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { $faltam += $cmd }
}
if (-not (Test-Path "C:\Program Files\Git\bin\bash.exe")) { $faltam += "Git for Windows (C:\Program Files\Git)" }
if ($faltam.Count) {
  Write-Host "   Falta instalar: $($faltam -join ', '). Instale e rode de novo." -ForegroundColor Red
  exit 1
}
foreach ($cmd in "opencode", "agy", "skillshare") {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    Write-Host "   Aviso: '$cmd' não encontrado. A orquestração funciona, mas sem esse agente ou painel." -ForegroundColor Yellow
  }
}
if ($primeira -and (Get-Process herdr-app -ErrorAction SilentlyContinue)) {
  Write-Host "   Feche o Herdr (todas as janelas) e rode de novo. Só a primeira instalação precisa disso." -ForegroundColor Red
  exit 1
}

Write-Host "2/4 Copiando scripts, templates, papéis, mods e layouts"
python (Join-Path $src "bin\herdr-atualizar") --instalar $src
if ($LASTEXITCODE -ne 0) {
  Write-Host "   A instalação parou (veja a mensagem acima). O que já tinha trocado voltou como estava." -ForegroundColor Red
  exit 1
}

Write-Host "3/4 PATH e linha de status"
$path = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not (($path -split ';') -contains $bin)) {
  [Environment]::SetEnvironmentVariable("Path", ($path.TrimEnd(';') + ";" + $bin), "User")
  Write-Host "   $bin entrou no PATH do usuário (vale para terminais abertos depois daqui)."
}

# A linha de status do Claude Code passa ao painel o % do limite do plano (herdr-statusline).
python (Join-Path $bin "herdr-statusline") --instalar (Join-Path (Split-Path (Split-Path $bin -Parent) -Parent) ".claude\settings.json")
if (Get-Command agy -ErrorAction SilentlyContinue) {   # o Antigravity passa a cota da semana pela linha de status dele
  python (Join-Path $bin "herdr-statusline") --instalar-agy (Join-Path (Split-Path (Split-Path $bin -Parent) -Parent) ".gemini\antigravity-cli\settings.json")
}

Write-Host "4/4 Conferindo"
& "C:\Program Files\Git\bin\bash.exe" -lc "export PATH=`"`$HOME/.local/bin:`$PATH`"; herdr-delegate --self-test >/dev/null && echo '   herdr-delegate ok'; herdr-role --self-test >/dev/null && echo '   herdr-role ok'; python `$HOME/.local/bin/herdr-runs --self-test >/dev/null && echo '   herdr-runs ok'; python `$HOME/.local/bin/herdr-watch --self-test >/dev/null && echo '   herdr-watch ok'; python `$HOME/.local/bin/herdr-ctos --self-test >/dev/null && echo '   herdr-ctos ok'; python `$HOME/.local/bin/herdr-models --self-test >/dev/null && echo '   herdr-models ok'; python `$HOME/.local/bin/herdr-uso --self-test >/dev/null && echo '   herdr-uso ok'; python `$HOME/.local/bin/herdr-statusline --self-test >/dev/null && echo '   herdr-statusline ok'; herdr-pergunta --self-test >/dev/null && echo '   herdr-pergunta ok'; python `$HOME/.local/bin/herdr-atualizar --self-test >/dev/null && echo '   herdr-atualizar ok'"
$menu = @{ Core = $core; App = $app; Bin = $bin }
if ($Respostas) { & (Join-Path $src "configurar.ps1") -Respostas $Respostas @menu }
elseif (-not $SemPerguntas -and ($primeira -or $Configurar)) { & (Join-Path $src "configurar.ps1") @menu }
Write-Host ""
if ($SemPerguntas) {
  Write-Host "Dux Herdr instalado. Abra o Herdr e escolha as telas em exibir → Telas (ou rode configurar.ps1)." -ForegroundColor Green
} else {
  Write-Host "Dux Herdr instalado. Abra o Herdr." -ForegroundColor Green
}
if (-not (Test-Path (Join-Path $app "mods\skillshare"))) {
  Write-Host "O layout orquestra tem o painel skillshare: instale o mod dele (veja o README)." -ForegroundColor Yellow
}
Write-Host "Para atualizar depois: botão Atualizar no painel, ou herdr-atualizar no Git Bash."
