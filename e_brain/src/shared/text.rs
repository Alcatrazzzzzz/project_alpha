//! Text helpers shared by feature slices.

/// Maximum snippet length in characters.
pub(crate) const SNIPPET_CHARS: usize = 200;

/// Truncates text to a readable snippet without splitting a character.
pub(crate) fn snippet(text: &str) -> String {
    if text.chars().count() <= SNIPPET_CHARS {
        return text.to_owned();
    }

    let mut snippet: String = text.chars().take(SNIPPET_CHARS).collect();
    snippet.push('…');
    snippet
}

#[cfg(test)]
mod tests {
    use super::{SNIPPET_CHARS, snippet};

    #[test]
    fn snippet_keeps_short_and_truncates_long() {
        assert_eq!(snippet("short"), "short");
        let long = "x".repeat(SNIPPET_CHARS + 1);
        let out = snippet(&long);
        assert_eq!(out.chars().count(), SNIPPET_CHARS + 1);
        assert!(out.ends_with('…'));
    }
}
