//! Signing in with Google on a computer. The user does it in their own browser, which then opens
//! an address on this computer with the answer. The other half is src/sync/google-auth.ts.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Mutex;
use std::thread::sleep;
use std::time::{Duration, Instant};

use tauri::{State, WebviewWindow};

type Result<T> = std::result::Result<T, String>;

const SIGN_IN: &str = "https://accounts.google.com/o/oauth2/v2/auth?";
const PATIENCE: Duration = Duration::from_secs(10 * 60);
const DONE: &str = include_str!("signed-in.html");

/// Where the browser's answer is expected. Signing in again takes the place of an earlier try.
#[derive(Default)]
pub struct Listening(Mutex<(u32, Option<TcpListener>)>);

/// Gives the port that the browser should call.
#[tauri::command(async)]
pub fn start_sign_in(listening: State<Listening>) -> Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(text)?;
    listener.set_nonblocking(true).map_err(text)?;
    let port = listener.local_addr().map_err(text)?.port();
    let mut now = listening.0.lock().unwrap_or_else(|e| e.into_inner());
    *now = (now.0 + 1, Some(listener));
    Ok(port)
}

/// Open Google's page and wait for the answer. Nothing if another try has taken over, or if the
/// user leaves it for long.
#[tauri::command(async)]
pub fn finish_sign_in(
    window: WebviewWindow,
    listening: State<Listening>,
    query: &str,
    state: &str,
) -> Result<Option<String>> {
    let (turn, listener) = {
        let mut now = listening.0.lock().unwrap_or_else(|e| e.into_inner());
        (now.0, now.1.take().ok_or("Signing in has not been started.")?)
    };
    open::that_detached(format!("{SIGN_IN}{query}")).map_err(text)?;
    let still = || listening.0.lock().unwrap_or_else(|e| e.into_inner()).0 == turn;
    let answer = wait_for(&listener, state, PATIENCE, still);
    if answer.is_some() {
        let _ = window.set_focus();
    }
    Ok(answer)
}

fn wait_for(
    listener: &TcpListener,
    state: &str,
    patience: Duration,
    still: impl Fn() -> bool,
) -> Option<String> {
    let start = Instant::now();
    while start.elapsed() < patience && still() {
        match listener.accept() {
            Ok((stream, _)) => {
                if let Some(answer) = read_answer(stream, state) {
                    return Some(answer);
                }
            }
            Err(_) => sleep(Duration::from_millis(100)),
        }
    }
    None
}

/// The part after the question mark, if this is the browser with the answer that was asked for.
fn read_answer(mut stream: TcpStream, state: &str) -> Option<String> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    let mut request = vec![];
    let mut part = [0; 1024];
    while request.len() < 8192 && !request.contains(&b'\n') {
        match stream.read(&mut part) {
            Ok(0) | Err(_) => break,
            Ok(n) => request.extend(&part[..n]),
        }
    }
    let request = String::from_utf8_lossy(&request);
    let query = request
        .strip_prefix("GET /?")
        .and_then(|rest| rest.split(' ').next())
        .filter(|query| query.split('&').any(|pair| pair == format!("state={state}")));
    let (status, page) = match query {
        Some(_) => ("200 OK", DONE),
        None => ("404 Not Found", ""),
    };
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}",
        page.len()
    );
    query.map(str::to_string)
}

fn secret() -> Result<keyring::Entry> {
    keyring::Entry::new("com.samagrid.notesparrow", "google-drive").map_err(text)
}

/// Keep what is needed to stay signed in where Windows keeps passwords, or remove it.
#[tauri::command(async)]
pub fn keep_secret(value: Option<&str>) -> Result<()> {
    match (value, secret()?) {
        (Some(value), entry) => entry.set_password(value).map_err(text),
        (None, entry) => match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(text(error)),
        },
    }
}

#[tauri::command(async)]
pub fn read_secret() -> Result<Option<String>> {
    match secret()?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(text(error)),
    }
}

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_answer_that_was_asked_for_counts() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let to = listener.local_addr().unwrap();
        let browser = std::thread::spawn(move || {
            ["/favicon.ico", "/?code=bad&state=other", "/?state=mine&code=4%2Fgood"].map(|path| {
                let mut stream = TcpStream::connect(to).unwrap();
                write!(stream, "GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
                let mut answer = String::new();
                let _ = stream.read_to_string(&mut answer);
                answer
            })
        });
        let answer = wait_for(&listener, "mine", Duration::from_secs(20), || true);
        assert_eq!(answer.unwrap(), "state=mine&code=4%2Fgood");
        let pages = browser.join().unwrap();
        assert!(pages[0].starts_with("HTTP/1.1 404") && pages[1].starts_with("HTTP/1.1 404"));
        assert!(pages[2].contains("You can close this tab"));
        assert_eq!(wait_for(&listener, "mine", Duration::from_secs(20), || false), None);
    }
}
