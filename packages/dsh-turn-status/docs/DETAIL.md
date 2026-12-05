## What it does

Replace the plain working text with playful random phrases while keeping the official timer.

### Running status

Above the composer, a playful phrase is shown, followed by the official elapsed time.

![Running status above the composer shows a playful phrase followed by the official timer](images/status-light.png)

### Phrase close-up

![Close-up: a phrase such as burning CPU followed by the official elapsed time](images/phrase-light.png)

### Customize

Manage the list in **Plugins → Turn Status Phrases**. **Generate with AI** first tries remote web-search MCP tools in the current profile, then the host’s web search if needed. Exa over Streamable HTTP is an optional recommendation; a remote Tavily MCP with a compatible search tool also works at the protocol level. The plugin does not connect directly to stdio servers.

If quick search finds no usable material and a background agent is available, click **Deep search** to continue. The agent does not start automatically. The preview links to source material when a page URL is available; otherwise it labels the phrases as AI-generated without verifiable sources. **Use** fills the editor; **Save** applies the change. No end-to-end test was performed with a real Exa or Tavily account.

![Settings card to manage the phrase list](images/settings-light.png)
