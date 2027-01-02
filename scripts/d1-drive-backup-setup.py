"""Run locally, never in GitHub Actions. Uses official Google OAuth library."""
import argparse
import json
import os
import pathlib
import urllib.request

def main():
    from google_auth_oauthlib.flow import InstalledAppFlow
    parser=argparse.ArgumentParser()
    parser.add_argument("--client",required=True,help="Desktop OAuth client JSON from Google Cloud")
    parser.add_argument("--output",required=True,help="New local credential JSON, outside checkout")
    args=parser.parse_args()
    output=pathlib.Path(args.output).expanduser().resolve()
    checkout=pathlib.Path(__file__).resolve().parents[1]
    if checkout in output.parents or output.exists():
        raise SystemExit("Choose a new private output file outside the repository.")
    scope="https://www.googleapis.com/auth/drive.file"
    flow=InstalledAppFlow.from_client_secrets_file(args.client,scopes=[scope],autogenerate_code_verifier=True)
    creds=flow.run_local_server(port=0,access_type="offline",prompt="consent",authorization_prompt_message="Open the authorized Google consent page in your browser.",success_message="Authorization received; return to the terminal.")
    if set(creds.granted_scopes or creds.scopes or [])!={scope} or not creds.refresh_token:
        raise SystemExit("Consent did not return the required restricted scope and refresh token.")
    payload=json.dumps({"name":"CTI — Daily Encrypted Exports","mimeType":"application/vnd.google-apps.folder"}).encode()
    req=urllib.request.Request("https://www.googleapis.com/drive/v3/files?fields=id,name,ownedByMe,shared,permissions(type,role),webViewLink",method="POST",data=payload,headers={"Authorization":"Bearer "+creds.token,"Content-Type":"application/json"})
    with urllib.request.urlopen(req,timeout=60) as response:
        folder=json.load(response)
    if not folder.get("ownedByMe") or folder.get("shared") is not False or folder.get("permissions")!=[{"type":"user","role":"owner"}]:
        raise SystemExit("New folder privacy was not verified; stop.")
    fd=os.open(output,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    with os.fdopen(fd,"w") as f:
        json.dump({"client_id":creds.client_id,"client_secret":creds.client_secret,"refresh_token":creds.refresh_token},f)
    print("Created restricted-scope output folder ID: "+folder["id"])
    print("Credential saved in your private local file. Do not upload or paste it into chat.")
    print("Move the new folder into the approved private backup folder using Drive; keep the new folder ID.")

if __name__=="__main__":
    main()
