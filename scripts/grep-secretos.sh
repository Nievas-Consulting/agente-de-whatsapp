#!/usr/bin/env bash
# grep-secretos.sh: busca secretos por CONTENIDO en los archivos versionados, no por nombre.
#
# Por qué existe: el grep por nombre de archivo (`git ls-files | grep -i secret|token|env`)
# NO atrapó una API key de Retell dentro de `.env.example` y siete scripts `fase42-*.js`, ni el
# token vivo de ManyChat dentro de un backup `.json` de n8n cuyo README decía "los tokens están
# redactados". Los dos vivieron semanas en repos privados. Un secreto casi nunca está en un archivo
# que se llame "secreto".
#
# Uso:
#   scripts/grep-secretos.sh            # revisa TODO lo versionado (git ls-files)
#   scripts/grep-secretos.sh --staged   # revisa solo lo que está por commitear (para el hook)
#
# Sale con 0 si está limpio y con 1 si encontró algo. Imprime `ruta:línea · patrón · valor` con
# el valor ENMASCARADO (primeros 6 caracteres + …), así el hallazgo no vuelve a filtrar el secreto.
#
# Falsos positivos: si una línea tiene un valor que parece secreto y no lo es (un hash de ejemplo,
# un id público), agregale al final el marcador `grep-secretos:ignorar` y el script la saltea.
# Los placeholders con `<...>` (ej: `postgres://usuario:<CLAVE>@host`) no disparan la regla del DSN.
#
# Como pre-commit hook (opcional, por repo):
#   printf '#!/usr/bin/env bash\nexec scripts/grep-secretos.sh --staged\n' > .git/hooks/pre-commit
#   chmod +x .git/hooks/pre-commit
# Portable: bash + git + grep (GNU). Funciona en Git Bash de Windows.

set -u

raiz="$(git rev-parse --show-toplevel 2>/dev/null)" || { echo "No es un repo git." >&2; exit 2; }
cd "$raiz" || exit 2

modo="${1:-}"

# Archivos a revisar: todo lo versionado, o solo lo staged.
if [[ "$modo" == "--staged" ]]; then
  mapfile -d '' archivos < <(git diff --cached --name-only --diff-filter=ACM -z)
else
  mapfile -d '' archivos < <(git ls-files -z)
fi

# Exclusiones por ruta: lockfiles (hashes largos legítimos), binarios, dependencias y git.
excluir='(^|/)(node_modules|\.git|\.next|dist|out)/|(^|/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Cargo\.lock|poetry\.lock)$|\.(png|jpe?g|gif|webp|ico|svg|pdf|woff2?|ttf|otf|eot|mp[34]|zip|gz|tar)$'

candidatos=()
for a in "${archivos[@]}"; do
  [[ -z "$a" ]] && continue
  [[ "$a" =~ $excluir ]] && continue
  [[ -f "$a" ]] || continue
  candidatos+=("$a")
done

if [[ ${#candidatos[@]} -eq 0 ]]; then
  echo "grep-secretos: nada que revisar."
  exit 0
fi

# Patrones: nombre · regex (ERE). Del más específico al más genérico.
patrones=(
  'ManyChat|[0-9]{6,8}:[0-9a-f]{32}'
  'Shopify|shpat_[0-9a-fA-F]{16,}'
  'OpenAI/Stripe|sk-[A-Za-z0-9_-]{20,}'
  'Retell|key_[0-9a-f]{20,}'
  'GitHub|ghp_[A-Za-z0-9]{20,}'
  'Slack|xox[bap]-[A-Za-z0-9-]{10,}'
  'DSN con password|postgres(ql)?://[^:/@<>[:space:]]+:[^@<>[:space:]]+@'
  'JWT|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}'
  'AWS|AKIA[0-9A-Z]{16}'
  'hex largo|[0-9a-f]{32,}'
)

# Las skills vendorizadas (`.claude/skills/`) son documentacion de terceros que copiamos tal cual:
# sus ejemplos traen DSNs y tokens de manual, y nosotros nunca guardamos un secreto ahi. Si se
# revisan, el detector ladra por decenas de lineas que no vamos a tocar nunca: y un detector que
# ladra siempre se ignora. Nuestro codigo y nuestros docs SI se revisan enteros.
candidatos=($(printf '%s
' "${candidatos[@]}" | grep -v '^\.claude/skills/' || true))

hallazgos=0
for entrada in "${patrones[@]}"; do
  nombre="${entrada%%|*}"
  regex="${entrada#*|}"
  # -I saltea binarios; -n número de línea; -H siempre con ruta.
  while IFS= read -r linea; do
    [[ -z "$linea" ]] && continue
    ruta="${linea%%:*}"; resto="${linea#*:}"
    num="${resto%%:*}"; contenido="${resto#*:}"
    [[ "$contenido" == *"grep-secretos:ignorar"* ]] && continue
    valor="$(grep -oE -- "$regex" <<<"$contenido" | head -n1)"
    [[ -z "$valor" ]] && continue
    # Falsos positivos del patron mas generico ("hex largo"), acotados a proposito:
    # un hash que es NOMBRE DE ARCHIVO de imagen y un id de pagina de Notion no son credenciales.
    # Se filtra por lo que rodea al valor, no por el valor en si: un secreto de verdad en esa
    # misma linea seguiria saltando por alguno de los patrones especificos de arriba.
    # Un valor que DICE que es un ejemplo (xoxb-pendiente-crear-bot) no es un secreto.
    grep -qiE -- '(pendiente|reemplazar|placeholder|example|ejemplo|cambiar|xxxx|tu[_-]|your[_-])' <<<"$valor" && continue
    if [[ "$nombre" == "hex largo" ]]; then
      # Una linea de miles de caracteres es un bundle/HTML minificado: ahi un hex largo son colores
      # CSS pegados, no una credencial. Los formatos especificos (sk-, xoxb-, DSN) SI siguen saltando.
      (( ${#contenido} > 2000 )) && continue
      # Un hexadecimal suelto casi nunca es una credencial NUESTRA: los formatos que usamos
      # (ManyChat, Retell, n8n JWT, DSN) tienen su propio patron especifico arriba. En cambio hay
      # miles de ids que son hex: columnas de Monday, paginas de Notion, SHAs de git, nombres de
      # imagen. Si el detector ladra por todos, se ignora: y un candado que se ignora no protege.
      # Asi que el hex solo salta si la linea habla de una credencial.
      grep -qiE -- '(token|secret|password|passwd|api[_-]?key|apikey|bearer|auth|credential|clave)'         <<<"$contenido" || continue
      grep -qE -- "$valor\.(jpe?g|png|webp|gif|svg|avif|pdf|mp4)" <<<"$contenido" && continue
      grep -qiE -- "notion\.(so|com)/" <<<"$contenido" && continue
    fi
    # Un AKIA dentro de una imagen embebida (base64) es una coincidencia de bytes, no una llave.
    if [[ "$nombre" == "AWS" ]]; then
      grep -qE -- 'data:image/[a-z]+;base64,' <<<"$contenido" && continue
    fi
    # El DSN de ejemplo que se usa para EXPLICAR el patron no es un secreto.
    if [[ "$nombre" == "DSN con password" ]]; then
      grep -qiE -- '(usuario:password|user:password|<password>|:password@|usuario:clave)' <<<"$contenido" && continue
    fi
    enmascarado="${valor:0:6}…"
    printf '%s:%s · %s · %s\n' "$ruta" "$num" "$nombre" "$enmascarado"
    hallazgos=$((hallazgos + 1))
  done < <(grep -nHIE -- "$regex" "${candidatos[@]}" 2>/dev/null)
done

if [[ $hallazgos -gt 0 ]]; then
  echo
  echo "grep-secretos: $hallazgos posible(s) secreto(s). Si es un falso positivo, marca la línea con 'grep-secretos:ignorar'." >&2
  echo "Si es real: sácalo del archivo, ROTA la credencial (ya está en el historial) y pásalo a las variables del servidor (EasyPanel)." >&2
  exit 1
fi

echo "grep-secretos: limpio (${#candidatos[@]} archivos revisados)."
exit 0
