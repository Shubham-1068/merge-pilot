import fs from 'fs';
const p='E:/pj1/frontend/components/merge-queue/app.tsx';
let s=fs.readFileSync(p,'utf8');
const start=s.indexOf('function SettingsPanel');
const end=s.indexOf('function RescoreProgressPanel');
if(start<0||end<0||end<=start){ console.error('not found'); process.exit(1); }
const replacement = `function SettingsPanel({ repoId, config, isLoading, error, onRetry }: {
  repoId: string
  config: CanonicalQueueConfig | undefined
  isLoading: boolean
  error: unknown
  onRetry: () => void
}) {
  const [draft, setDraft] = useState("")
  const [draftObj, setDraftObj] = useState<CanonicalQueueConfig | null>(null)
  const [validation, setValidation] = useState<{ valid: boolean; errors: string[] } | null>(null)
  const [parseError, setParseError] = useState("")
  const [mode, setMode] = useState<"visual" | "json">("visual")
  useEffect(() => {
    if (config) {
      setDraft(JSON.stringify(config, null, 2))
      setDraftObj(config)
      setParseError("")
      setValidation(null)
    }
  }, [config, repoId])
  const validate = useMutation({
    mutationFn: (candidate: CanonicalQueueConfig) => queueApi.validateConfig(repoId, candidate),
    retry: false,
    onSuccess: (result) => {
      const errors = (result.errors ?? []).map((item) => \`\${item.path.join(".")}: \${item.message}\`)
      setValidation({ valid: result.valid, errors })
    },
    onError: (reason) => toast.error(reason instanceof Error ? reason.message : "Configuration validation failed."),
  })
  const applyObject = (next: CanonicalQueueConfig) => {
    setDraftObj(next)
    setDraft(JSON.stringify(next, null, 2))
    setValidation(null)
    setParseError("")
  }
  const applyJson = (value: string) => {
    setDraft(value)
    setValidation(null)
    try {
      const parsed: unknown = JSON.parse(value)
      if (!isRecord(parsed)) { setParseError("Configuration must be a JSON object."); setDraftObj(null); return }
      setParseError("")
      setDraftObj(parsed as CanonicalQueueConfig)
    } catch (reason) {
      setParseError(reason instanceof Error ? reason.message : "Invalid JSON.")
      setDraftObj(null)
    }
  }
  const setField = (path: string[], value: unknown) => {
    const base: any = structuredClone(draftObj ?? config ?? {})
    let cur: any = base
    for (let i = 0; i < path.length - 1; i++) { cur[path[i]] = { ...(cur[path[i]] ?? {}) }; cur = cur[path[i]] }
    cur[path[path.length - 1]] = value
    applyObject(base)
  }
  const get = (path: string[], fallback: any = undefined) => {
    let cur: any = draftObj ?? config
    for (const key of path) cur = cur?.[key]
    return cur ?? fallback
  }
  const protectedPaths = Array.isArray(get(["protected","paths"], [])) ? get(["protected","paths"], []) as string[] : []
  const nonFunctionalPaths = Array.isArray(get(["classification","nonFunctionalPaths"], [])) ? get(["classification","nonFunctionalPaths"], []) as string[] : []
  const rules = Array.isArray(get(["autoMerge","rules"], [])) ? get(["autoMerge","rules"], []) as any[] : []

  return <div className="flex flex-col gap-6">
    <PageHeading eyebrow="Rules and safety" title="Settings" description="Review and validate the canonical backend configuration. Use the visual editor or raw JSON. Validation does not save changes." />
    {isLoading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={onRetry} /> : config && <>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(280px,0.8fr)]">
        <Card>
          <CardHeader className="gap-4 border-b">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base"><FileCode2 className="size-4" />Validate configuration</CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">Edit visually or in raw JSON. Both views stay in sync.</p>
              </div>
              <div className="flex gap-1">
                <Button size="sm" variant={mode === "visual" ? "secondary" : "ghost"} onClick={() => setMode("visual")}>Visual editor</Button>
                <Button size="sm" variant={mode === "json" ? "secondary" : "ghost"} onClick={() => setMode("json")}>Raw JSON</Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-5">
            {mode === "visual" ? <div className="flex flex-col gap-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-sm">
                  <span className="font-medium">Merge method</span>
                  <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={String(get(["merge","method"], "squash"))} onChange={(e) => setField(["merge","method"], e.target.value)}>
                    {["merge","squash","rebase"].map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                  <span className="text-xs text-muted-foreground">How approved PRs are merged.</span>
                </label>
                <label className="flex flex-col gap-1.5 text-sm">
                  <span className="font-medium">Minimum approvals</span>
                  <Input type="number" min={0} value={Number(get(["merge","minApprovals"], 0))} onChange={(e) => setField(["merge","minApprovals"], Number(e.target.value || 0))} />
                  <span className="text-xs text-muted-foreground">Required for functional PRs.</span>
                </label>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="flex items-center justify-between gap-3 rounded-md border p-3">
                  <div><p className="text-sm font-medium">Require green checks</p><p className="text-xs text-muted-foreground">Block merge when checks fail.</p></div>
                  <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={Boolean(get(["merge","requireChecksGreen"], false))} onChange={(e) => setField(["merge","requireChecksGreen"], e.target.checked)} />
                </label>
                <label className="flex items-center justify-between gap-3 rounded-md border p-3">
                  <div><p className="text-sm font-medium">Dry run</p><p className="text-xs text-muted-foreground">Evaluate without merging.</p></div>
                  <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={Boolean(get(["merge","dryRun"], false))} onChange={(e) => setField(["merge","dryRun"], e.target.checked)} />
                </label>
              </div>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">LLM minimum confidence</span>
                <Input type="number" min={0} max={1} step={0.01} value={Number(get(["llm","minConfidence"], 0))} onChange={(e) => setField(["llm","minConfidence"], Number(e.target.value || 0))} />
                <span className="text-xs text-muted-foreground">Value between 0 and 1.</span>
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">Protected paths</span>
                <Textarea rows={5} className="font-mono text-xs" value={protectedPaths.join("\\n")} onChange={(e) => setField(["protected","paths"], e.target.value.split(/\\r?\\n/).map((s) => s.trim()).filter(Boolean))} placeholder="One path/glob per line" />
                <span className="text-xs text-muted-foreground">One path or glob per line. These are treated as sensitive.</span>
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">Non-functional paths</span>
                <Textarea rows={4} className="font-mono text-xs" value={nonFunctionalPaths.join("\\n")} onChange={(e) => setField(["classification","nonFunctionalPaths"], e.target.value.split(/\\r?\\n/).map((s) => s.trim()).filter(Boolean))} placeholder="One path/glob per line" />
                <span className="text-xs text-muted-foreground">One path or glob per line.</span>
              </label>
              <div className="rounded-md border bg-muted/30 p-3">
                <p className="text-sm font-medium">Auto-merge rules</p>
                <p className="mt-1 text-xs text-muted-foreground">{rules.length ? \`\${rules.length} rule(s) configured. Edit full rule details in Raw JSON.\` : "No rules returned."}</p>
                {rules.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{rules.map((r: any, i: number) => <Badge key={String(r.id ?? i)} variant="secondary" className="font-mono">{String(r.id ?? \`rule-\${i + 1}\`)} · {String(r.action ?? "unknown")}</Badge>)}</div>}
              </div>
            </div>
            : <div>
                <Textarea value={draft} onChange={(event) => applyJson(event.target.value)} rows={24} className="font-mono text-xs" aria-label="Configuration JSON draft" />
                <p className="mt-2 text-xs text-muted-foreground">Edits here update the visual editor when the JSON is valid.</p>
              </div>}
            {parseError && <p role="alert" className="mt-3 text-sm text-destructive">{parseError}</p>}
            {validation && <div className={\`mt-3 rounded-md border p-3 text-sm \${validation.valid ? "border-emerald-600/30 bg-emerald-600/5" : "border-destructive/30 bg-destructive/5"}\`}>
              <p className="font-medium">{validation.valid ? "Configuration is valid." : "Configuration errors"}</p>
              {validation.errors.map((message, index) => <p key={\`\${index}-\${message}\`} className="mt-1 text-muted-foreground">{message}</p>)}
            </div>}
            <div className="mt-4 flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">Validates against backend rules only. No save endpoint.</p>
              <Button disabled={validate.isPending} onClick={() => {
                try {
                  const candidate: unknown = JSON.parse(draft)
                  if (!isRecord(candidate)) { setParseError("Configuration must be a JSON object."); return }
                  setParseError(""); validate.mutate(candidate as CanonicalQueueConfig)
                } catch (reason) { setParseError(reason instanceof Error ? reason.message : "Invalid JSON.") }
              }}>{validate.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}Validate draft</Button>
            </div>
          </CardContent>
        </Card>
        <div className="flex flex-col gap-5">
          <Card><CardHeader><CardTitle className="text-base">Current values</CardTitle></CardHeader><CardContent className="flex flex-col gap-3 text-sm">
            <p>Method: <strong>{String(get(["merge","method"], "Unavailable"))}</strong></p>
            <p>Require green checks: <strong>{displayBoolean(get(["merge","requireChecksGreen"]))}</strong></p>
            <p>Functional PR minimum approvals: <strong>{String(get(["merge","minApprovals"], "Unavailable"))}</strong></p>
            <p>Dry run: <strong>{displayBoolean(get(["merge","dryRun"]))}</strong></p>
            <p className="text-xs text-muted-foreground">This approval count applies to functional PRs. Non-functional auto-merge skips this app-level approval gate, but GitHub branch protection can still require approvals. Settings are read only here.</p>
          </CardContent></Card>
          <Card><CardHeader><CardTitle className="text-base">Protected paths</CardTitle></CardHeader><CardContent>
            {protectedPaths.length
              ? <div className="flex flex-wrap gap-2">{protectedPaths.map((path) => <Badge key={path} variant="secondary" className="font-mono">{path}</Badge>)}</div>
              : <p className="text-sm text-muted-foreground">No protected paths were returned.</p>}
          </CardContent></Card>
        </div>
      </div>
    </>}
  </div>
}

`;
fs.writeFileSync(p, s.slice(0,start) + replacement + s.slice(end));
console.log('ok');
