# F4 – Despliegue multisite con Nginx: dominios, certificados y HTTPS

**Alumno:** Carlos Climent 

## 1. Arquitectura

```
Navegador / curl (anfitrión)
   │  http://www.nexa.test:8080        ──►  puerto externo 8080 ─► interno 80   ─┐
   │  http://intranet.nexa.test:8080   ──►  puerto externo 8080 ─► interno 80   ─┤  Contenedor "web"
   │  https://intranet.nexa.test:8443  ──►  puerto externo 8443 ─► interno 443  ─┘  (nginx:1.28-alpine)
```

| Dominio | Protocolo | Puerto externo | Puerto interno | Raíz |
|---|---|---|---|---|
| www.nexa.test | HTTP | 8080 | 80 | /srv/sites/www |
| intranet.nexa.test | HTTP (301 → HTTPS) | 8080 | 80 | — (solo redirige) |
| intranet.nexa.test | HTTPS | 8443 | 443 | /srv/sites/intranet |

Ficheros: `compose.yaml`, `nginx/default.conf`, `sites/` (www, intranet, assets compartidos), `certs/` (solo `intranet.crt` público; la clave `intranet.key` está en `.gitignore`).

Arranque: `docker compose up -d` · Parada: `docker compose down`.

> **Nota sobre el entorno de pruebas.** Las evidencias se obtuvieron con el mismo `default.conf` y los mismos sitios sobre Nginx real, con los puertos 8080/8443 equivalentes al mapeo de Compose (80→8080, 443→8443). Los curl son los de la práctica.

## 2. Sitios virtuales HTTP y resolución de nombres

`nginx -t` correcto y ambos sitios responden 200 con contenido distinto (`<title>NEXA Technologies</title>` frente a `<title>NEXA Intranet</title>`), y el CSS compartido se sirve en ambos con 200:

```
$ curl -i -H "Host: www.nexa.test" http://localhost:8080/            -> HTTP/1.1 200 OK  (Content-Length: 828)
$ curl -i -H "Host: intranet.nexa.test" http://localhost:8080/       -> HTTP/1.1 200 OK  (Content-Length: 813)
$ curl -I -H "Host: www.nexa.test" http://localhost:8080/assets/style.css           -> 200 OK
$ curl -I -H "Host: intranet.nexa.test" http://localhost:8080/assets/connection.js  -> 200 OK
```

Con `127.0.0.1 www.nexa.test intranet.nexa.test` en el archivo hosts:

```
$ curl -sI http://www.nexa.test:8080/       -> HTTP/1.1 200 OK
$ curl -sI http://intranet.nexa.test:8080/  -> HTTP/1.1 200 OK
$ curl --resolve www.nexa.test:8080:127.0.0.1 -sI http://www.nexa.test:8080/ -> HTTP/1.1 200 OK
```

**¿Por qué comparten IP y puerto?** Porque Nginx elige el sitio virtual por el nombre que el cliente envía en la cabecera `Host`, no por la IP ni el puerto. Los dos nombres apuntan a 127.0.0.1:8080 y Nginx compara `Host` con cada `server_name` para decidir qué bloque `server` atiende la petición.

**`nslookup`:** `nslookup example.com` devuelve las IP públicas del dominio porque existe en el DNS público. `nslookup www.nexa.test` falla (NXDOMAIN) porque `.test` es un TLD reservado para pruebas sin resolución pública. Tampoco consulta el archivo hosts, por eso no es una prueba fiable de la resolución local

```
$ nslookup example.com
Non-authoritative answer:
Name: example.com   Address: 172.66.147.243
Name: example.com   Address: 104.20.23.154
(y dos direcciones IPv6)

$ nslookup www.nexa.test
** server can't find www.nexa.test: NXDOMAIN
```

**Diferencias:**
- **DNS:** sistema distribuido que traduce nombres a IP consultando servidores.
- **hosts:** archivo local del equipo con nombre→IP; se consulta antes que el DNS y solo afecta a ese equipo.
- **`--resolve`:** fija nombre:puerto→IP solo para esa ejecución de curl; no toca el sistema ni el navegador.
- **Cabecera `Host`:** dato HTTP que el cliente envía indicando a qué sitio quiere acceder.
- **`server_name`:** directiva de Nginx con el nombre que debe coincidir con `Host` para seleccionar ese bloque.

## 3. Certificado autofirmado

```
openssl req -x509 -nodes -days 30 -newkey rsa:2048 -keyout certs/intranet.key -out certs/intranet.crt \
  -subj "/CN=intranet.nexa.test" -addext "subjectAltName=DNS:intranet.nexa.test"
```

| Campo | Valor |
|---|---|
| Sujeto | `CN = intranet.nexa.test` |
| Emisor | `CN = intranet.nexa.test` |
| Validez | Dec 21 05:22:07 2026 GMT → Jan 20 05:22:07 2027 GMT |
| Algoritmo de firma | sha256WithRSAEncryption |
| Clave pública | RSA 2048 bits |
| SAN | `DNS:intranet.nexa.test` |

**¿Por qué sujeto y emisor coinciden?** Es autofirmado: el certificado lo firma su propia clave privada, sin autoridad certificadora externa, así que se emite a sí mismo. Por eso ningún cliente lo reconoce como de confianza por defecto.

La clave privada (`certs/intranet.key`, `chmod 600`) **no se entrega ni se sube a Git**: `git check-ignore certs/intranet.key` → `certs/intranet.key`.

## 4. HTTPS sin redirección

Tras añadir el bloque `listen 443 ssl;`, `nginx -t` correcto y recarga:

| URL | Resultado |
|---|---|
| http://www.nexa.test:8080/ | 200, portal público |
| http://intranet.nexa.test:8080/ | 200, intranet por HTTP (puerto 8080, "HTTP" en datos de conexión) |
| https://intranet.nexa.test:8443/ | Advertencia de confianza en navegador; al continuar muestra "HTTPS \| Puerto: 8443" |

### Cifrado, confianza e identidad

| Prueba | Resultado real |
|---|---|
| `curl -I https://intranet.nexa.test:8443/` | `curl: (60) SSL certificate problem: self-signed certificate` |
| `curl -k -I ...` | `HTTP/1.1 200 OK` |
| `curl --cacert certs/intranet.crt -I ...` | `HTTP/1.1 200 OK` |
| `curl --cacert certs/intranet.crt -I https://localhost:8443/` | `curl: (60) SSL: no alternative certificate subject name matches target host name 'localhost'` |

- **Normal:** el canal TLS se puede establecer, pero curl no confía en el emisor (autofirmado) y aborta: fallo de **confianza**.
- **`-k`:** sigue cifrando, pero no comprueba identidad ni confianza; cualquiera podría suplantar al servidor sin que lo notemos. No válido en producción.
- **`--cacert`:** confiamos solo en este certificado, solo en esta ejecución, sin tocar el almacén del sistema. Se valida cadena y nombre.
- **Nombre incorrecto:** la cadena es de confianza (usamos `--cacert`), pero `localhost` no está en el SAN. Es un fallo de **identidad** (el certificado no es para ese nombre), distinto del de confianza anterior (emisor desconocido). No se arregla con `-k`, sino usando el nombre correcto.

## 5. Redirección y acceso diferenciado

El bloque HTTP de la intranet pasa a `return 301 https://intranet.nexa.test:8443$request_uri;`.

```
$ curl -I http://intranet.nexa.test:8080/                         -> HTTP/1.1 301 Moved Permanently
$ curl --cacert certs/intranet.crt -I -L http://intranet.nexa.test:8080/
HTTP/1.1 301 Moved Permanently
Location: https://intranet.nexa.test:8443/
HTTP/1.1 200 OK
$ curl -I http://www.nexa.test:8080/                              -> HTTP/1.1 200 OK
$ curl -I "http://intranet.nexa.test:8080/index.html?origen=prueba"
HTTP/1.1 301 Moved Permanently
Location: https://intranet.nexa.test:8443/index.html?origen=prueba
```

| Acceso | Resultado final |
|---|---|
| Portal HTTP | 200, sin redirección |
| Intranet HTTP | 301 hacia HTTPS |
| Intranet HTTPS validada | 200 |

**¿Se conserva la ruta y la consulta?** Sí: `$request_uri` incluye la ruta y los parámetros (`/index.html?origen=prueba`).

## 6. Diagnóstico de incidencias

| Incidencia | Prueba | Resultado |
|---|---|---|
| Recurso inexistente | `curl -I http://www.nexa.test:8080/noexiste` | `404 Not Found`; en el log de accesos: `"HEAD /noexiste HTTP/1.1" 404` |
| Ruta de certificado incorrecta | `ssl_certificate` → `/etc/nginx/certs/NOEXISTE.crt` + `nginx -t` | `[emerg] cannot load certificate "/etc/nginx/certs/NOEXISTE.crt": ... No such file or directory` → `test failed`. No se recargó; se restauró la ruta, `nginx -t` correcto y HTTPS vuelve a dar 200 |
| Puerto incorrecto en redirección | `8443` → `9443` en `return`, validar y recargar | `nginx -t` correcto; `HTTP/1.1 301` con `Location: https://intranet.nexa.test:9443/`. Restaurado 8443: 301 → `Location: ...:8443/` y 200 final con `-L` |

**¿Qué capa provoca cada error?**
- 404: capa **HTTP/aplicación** (Nginx no encuentra el recurso en la raíz).
- Certificado inexistente: **configuración de Nginx** (archivo ausente, se detecta al cargar la config).
- Puerto 9443: **configuración lógica / red** (la sintaxis es válida, pero el destino es incorrecto).

**¿Por qué `nginx -t` detecta la ruta del certificado pero no el puerto 9443?** `nginx -t` comprueba sintaxis y que los archivos referenciados existan y se puedan cargar. El puerto de `return` es solo texto de la URL de `Location`; Nginx no sabe qué puerto se publica en el anfitrión (eso lo decide Docker Compose) ni comprueba que haya algo escuchando allí. El fallo solo aparece cuando el cliente intenta usarlo.

**¿Por qué un error de validación TLS del cliente puede no aparecer en el log de accesos HTTP?** El log de accesos registra peticiones HTTP completas. Si el cliente rechaza el certificado, aborta durante el handshake TLS, antes de enviar ninguna petición HTTP, así que Nginx no tiene petición que registrar (a lo sumo aparece algo en el log de errores).

### Ampliación: sitio por defecto

Antes: `curl -i -H "Host: desconocido.test" http://localhost:8080/` → `200 OK` con `<title>NEXA Technologies</title>` (responde el primer bloque, el portal público). Tras añadir `listen 80 default_server; server_name _; return 404;` → `404 Not Found`. Los sitios legítimos siguen funcionando: portal 200, intranet 301 y HTTPS 200.

`default_server` marca qué bloque atiende las peticiones cuyo `Host` no coincide con ningún `server_name`; sin él, Nginx usa el primero definido para ese puerto. Solo afecta a HTTP (puerto 80), no al 443.

## 7. Cierre

```
docker compose down
```
y eliminar de hosts la línea `127.0.0.1 www.nexa.test intranet.nexa.test`.

> Regenerar el certificado: comando del apartado 3 (la clave no se versiona).
