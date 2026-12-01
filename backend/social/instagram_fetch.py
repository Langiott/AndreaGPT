"""Scarica i post salvati e con "mi piace" dell'account Instagram (cookie sessionid del browser).

Legge su stdin un JSON {cookie, sources, limit, known} e scrive su stdout {user, posts, errors}.
Solo l'elenco: ogni post ha didascalia, autore, link e gli URL di immagini e video, che il backend
scarica un post alla volta.
Usa le API web di www.instagram.com, le stesse del browser da cui viene il cookie.
"""
import gzip
import json
import sys
import time
import zlib
from http.client import IncompleteRead
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlencode, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

API = "https://www.instagram.com/api/v1/"
FEEDS = {"saved": "feed/saved/posts/", "liked": "feed/liked/"}
# Il feed dei mi piace risponde solo all'app mobile ("useragent mismatch" dal browser).
APP_API = "https://i.instagram.com/api/v1/"
APP_AGENT = "Instagram 361.0.0.35.82 (iPhone13,2; iOS 17_0; it_IT; it; scale=3.00; 1170x2532; 674117118)"
WEB_APP_ID = "936619743392459"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
    "X-IG-App-ID": WEB_APP_ID,
    "X-Requested-With": "XMLHttpRequest",
    "Referer": "https://www.instagram.com/",
    "Accept": "application/json",
    "Accept-Encoding": "gzip, deflate",
}
# Il feed dei Salvati risponde con JSON alle richieste Fetch della pagina Instagram.
SAVED_HEADERS = {
    "X-IG-App-ID": WEB_APP_ID,
    "Accept": "*/*",
    "Accept-Language": "*",
    "Sec-Fetch-Mode": "cors",
    "Accept-Encoding": "gzip, deflate",
}
MAX_IMAGES = 10
MAX_VIDEOS = 3
MAX_RESPONSE_BYTES = 32 * 1024 * 1024
# I post già letti si saltano e si scende nei più vecchi: oltre queste pagine per feed ci si ferma.
MAX_PAGES = 25


def parse_cookie(raw):
    """Accetta l'header Cookie copiato dal browser ("a=1; b=2") oppure il solo valore di sessionid."""
    raw = raw.strip()
    if raw.lower().startswith("cookie:"):
        raw = raw[7:]
    if ";" not in raw and not raw.startswith("sessionid="):
        return {"sessionid": raw}
    cookies = {}
    for part in raw.split(";"):
        name, _, value = part.strip().partition("=")
        if name and value:
            cookies[name] = value
    return cookies if "sessionid" in cookies else {"sessionid": raw}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class AuthenticationError(ValueError):
    pass


class ResponseFormatError(ValueError):
    pass


class HtmlResponseError(ResponseFormatError):
    pass


def response_json(response):
    status = response.status
    encoding = response.headers.get("Content-Encoding", "identity").strip().lower()
    try:
        if encoding in ("gzip", "x-gzip"):
            with gzip.GzipFile(fileobj=response) as decoded:
                payload = decoded.read(MAX_RESPONSE_BYTES + 1)
        elif encoding in ("", "identity", "deflate"):
            payload = response.read(MAX_RESPONSE_BYTES + 1)
            if encoding == "deflate" and len(payload) <= MAX_RESPONSE_BYTES:
                try:
                    decoder = zlib.decompressobj()
                    payload = decoder.decompress(payload, MAX_RESPONSE_BYTES + 1)
                except zlib.error:
                    decoder = zlib.decompressobj(-zlib.MAX_WBITS)
                    payload = decoder.decompress(payload, MAX_RESPONSE_BYTES + 1)
                if len(payload) <= MAX_RESPONSE_BYTES and not decoder.eof:
                    raise EOFError
        else:
            raise ResponseFormatError(f"Instagram ha restituito una compressione non supportata (HTTP {status}).")
    except (gzip.BadGzipFile, EOFError, zlib.error):
        raise ResponseFormatError(f"Instagram ha restituito una risposta compressa incompleta o non valida (HTTP {status}).") from None

    if len(payload) > MAX_RESPONSE_BYTES:
        raise ResponseFormatError(f"La risposta di Instagram supera la dimensione prevista per una pagina del feed (HTTP {status}).")
    payload = payload.removeprefix(b"\xef\xbb\xbf").lstrip().removeprefix(b"for (;;);")
    try:
        return json.loads(payload)
    except (ValueError, RecursionError):
        content_type = response.headers.get("Content-Type", "").partition(";")[0].strip().lower()
        if content_type in ("text/html", "application/xhtml+xml") or payload[:32].lower().startswith((b"<!doctype html", b"<html")):
            raise HtmlResponseError(f"Instagram ha restituito una pagina web invece dei dati del feed (HTTP {status}).") from None
        if not payload.strip():
            raise ResponseFormatError(f"Instagram ha risposto senza inviare i dati del feed (HTTP {status}).") from None
        raise ResponseFormatError(f"Instagram ha restituito dati che non sono JSON valido (HTTP {status}).") from None


def authentication_error(message, status):
    if message == "login_required":
        return AuthenticationError(f"Instagram richiede l’accesso per la sincronizzazione (HTTP {status}).")
    if message in ("challenge_required", "checkpoint_required"):
        return AuthenticationError(f"Instagram richiede una verifica dell’account nel browser (HTTP {status}).")
    return None


def redirect_error(error):
    status = error.code
    location = error.headers.get("Location", "").strip()
    if not location:
        return ValueError(f"Instagram ha reindirizzato la sincronizzazione senza indicare la destinazione (HTTP {status}).")
    try:
        target = urlsplit(urljoin(error.url, location))
    except ValueError:
        return ValueError(f"Instagram ha restituito una destinazione di reindirizzamento non valida (HTTP {status}).")

    host = target.hostname or ""
    if target.scheme != "https" or (host != "instagram.com" and not host.endswith(".instagram.com")):
        return ValueError(f"Instagram ha reindirizzato la sincronizzazione a una destinazione esterna (HTTP {status}).")

    route = target.path.strip("/").lower().split("/")
    if route[:2] == ["accounts", "login"]:
        return authentication_error("login_required", status)
    if route[0] in ("challenge", "checkpoint") or route[:2] in (["accounts", "challenge"], ["accounts", "checkpoint"]):
        return authentication_error("challenge_required", status)
    if route[0] == "consent" or route[:2] == ["privacy", "consent"]:
        return AuthenticationError(f"Instagram richiede una conferma delle preferenze nel browser (HTTP {status}).")
    if not route[0]:
        destination = "alla pagina iniziale di Instagram"
    elif route[0] == "accounts":
        destination = "a una pagina dell’account Instagram"
    elif route[0] == "api":
        destination = "a un altro indirizzo dell’API Instagram"
    else:
        destination = "a una pagina Instagram fuori dal feed"
    return ValueError(f"Instagram ha reindirizzato la sincronizzazione {destination} (HTTP {status}).")


def request_error(error):
    status = error.code
    if status in (301, 302, 303, 307, 308):
        return redirect_error(error)
    if status == 429:
        return ValueError("Instagram ha limitato le richieste (HTTP 429). Riprova più tardi.")
    if status in (400, 401, 403):
        try:
            data = json.loads(error.read(16_384))
        except (OSError, ValueError):
            data = None
        auth_error = authentication_error(data.get("message"), status) if isinstance(data, dict) else None
        if auth_error:
            return auth_error
    if status == 401:
        return authentication_error("login_required", status)
    if status == 403:
        return ValueError("Instagram ha negato l’accesso al feed da AndreaGPT (HTTP 403). La risposta non indica se ID_SESSION è scaduto.")
    return ValueError(f"Richiesta Instagram non riuscita (HTTP {status}).")


class Instagram:
    def __init__(self, cookies):
        self.opener = build_opener(NoRedirect())
        self.session_headers = {"Cookie": "; ".join(f"{name}={value}" for name, value in cookies.items())}
        if cookies.get("csrftoken"):
            self.session_headers["X-CSRFToken"] = cookies["csrftoken"]

    def get(self, path, params=None, app=False):
        base_headers = SAVED_HEADERS if path == FEEDS["saved"] and not app else HEADERS
        headers = {**base_headers, **self.session_headers}
        if app:
            headers["User-Agent"] = APP_AGENT
        url = (APP_API if app else API) + path
        if params:
            url += "?" + urlencode(params)
        try:
            with self.opener.open(Request(url, headers=headers), timeout=30) as response:
                status = response.status
                data = response_json(response)
        except HTTPError as error:
            with error:
                raise request_error(error) from None
        except (URLError, TimeoutError, IncompleteRead, ConnectionError):
            raise ValueError("Connessione a Instagram non disponibile.") from None
        except ResponseFormatError:
            raise
        except ValueError:
            raise ValueError("Richiesta a Instagram non valida.") from None
        if not isinstance(data, dict):
            raise ValueError("Risposta Instagram con formato inatteso.")
        if data.get("status") != "ok":
            auth_error = authentication_error(data.get("message"), status)
            if auth_error:
                raise auth_error
            raise ValueError(f"Instagram ha rifiutato l’accesso al feed (HTTP {status}).")
        return data


def media_of(item):
    """I feed dei salvati incapsulano il post in "media", quelli dei mi piace no."""
    return item.get("media", item)


def best_image(node):
    candidates = (node.get("image_versions2") or {}).get("candidates") or []
    return candidates[0]["url"] if candidates else None


def best_video(node):
    versions = node.get("video_versions") or []
    return versions[0]["url"] if versions else None


def media_urls(media):
    """URL di immagini (anche dei caroselli) e video; i video servono solo alla trascrizione."""
    nodes = media.get("carousel_media") or [media]
    images = [url for url in map(best_image, nodes) if url][:MAX_IMAGES]
    videos = [url for url in map(best_video, nodes) if url][:MAX_VIDEOS]
    return images, videos


def fetch(request):
    cookies = parse_cookie(request["cookie"])
    session_id = unquote(cookies["sessionid"])
    cookies.setdefault("ds_user_id", session_id.split(":")[0])
    client = Instagram(cookies)
    # La risposta del profilo aiuta a distinguere un problema del feed da un errore di accesso.
    try:
        form_data = client.get("accounts/edit/web_form_data/").get("form_data")
    except ValueError:
        form_data = None
    user = form_data.get("username", "") if isinstance(form_data, dict) else ""

    known = set(request.get("known") or [])
    limit = int(request.get("limit") or 30)
    # "both": solo i post salvati a cui hai anche messo mi piace; si scorre il feed dei salvati.
    both = bool(request.get("both"))
    sources = ["saved"] if both else request.get("sources") or list(FEEDS)
    posts, errors, by_code, seen = [], [], {}, {}
    authentication_required = False
    for source in sources:
        params, count, pages = {}, 0, 0
        try:
            while count < limit and pages < MAX_PAGES:
                data = client.get(FEEDS[source], params, app=source == "liked")
                pages += 1
                for item in data.get("items") or []:
                    media = media_of(item)
                    code = media.get("code")
                    if not code or (both and not media.get("has_liked")):
                        continue
                    if code in known:
                        # già analizzato: si salta e si continua coi più vecchi, segnando la fonte trovata
                        seen.setdefault(code, set()).update(["saved", "liked"] if both else [source])
                        continue
                    count += 1
                    if code in by_code:
                        by_code[code]["sources"].append(source)
                        continue
                    images, videos = media_urls(media)
                    post = {
                        "id": code,
                        "url": f"https://www.instagram.com/p/{code}/",
                        "author": (media.get("user") or {}).get("username", ""),
                        "caption": ((media.get("caption") or {}).get("text") or "").strip(),
                        "takenAt": media.get("taken_at"),
                        "sources": ["saved", "liked"] if both else [source],
                        "images": images,
                        "videos": videos,
                    }
                    by_code[code] = post
                    posts.append(post)
                    if count >= limit:
                        break
                if not data.get("more_available") or not data.get("next_max_id"):
                    break
                params = {"max_id": data["next_max_id"]}
                time.sleep(2)  # ritmo umano tra le pagine: evita il blocco temporaneo dell'account
        except Exception as error:
            authentication_required |= isinstance(error, AuthenticationError)
            detail = str(error)
            if isinstance(error, HtmlResponseError):
                if user:
                    detail = f"Instagram ha riconosciuto la sessione per il profilo. {detail}"
                detail += " Usa «Importa da Instagram» con i file JSON esportati da Meta."
            errors.append(f"{'Salvati' if source == 'saved' else 'Mi piace'}: {detail}")
    return {"user": user, "posts": posts, "errors": errors, "authRequired": authentication_required, "seen": {code: sorted(found) for code, found in seen.items()}}


def main():
    try:
        result = fetch(json.loads(sys.stdin.buffer.read().decode("utf-8-sig")))
    except Exception as error:
        result = {"error": str(error)}
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8") + b"\n")


if __name__ == "__main__":
    main()
