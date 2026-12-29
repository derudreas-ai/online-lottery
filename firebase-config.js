rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isSignedIn() {
      return request.auth != null;
    }

    function isLotteryAdmin() {
      return isSignedIn()
        && request.auth.token.email == "derudreams@gmail.com"
        && request.auth.token.email_verified == true;
    }

    function validPublicTicketCreate(ticketId) {
      let d = request.resource.data;
      return d.keys().hasOnly(["poolId", "ticket", "status", "maskedName", "createdAt"])
        && d.poolId is string && d.poolId.size() > 0 && d.poolId.size() <= 40
        && d.ticket is string && d.ticket.matches("^T-\\d{3}$")
        && ticketId == (d.poolId + "_" + d.ticket)
        && d.status == "pending"
        && d.maskedName is string && d.maskedName.size() > 0 && d.maskedName.size() <= 40;
    }

    match /pools/{poolId} {
      allow read: if true;
      allow create, update, delete: if isLotteryAdmin();
    }

    match /tickets/{ticketId} {
      allow read: if true;
      allow create: if !exists(/databases/$(database)/documents/tickets/$(ticketId))
        && validPublicTicketCreate(ticketId);
      allow update, delete: if isLotteryAdmin();

      match /private/{docId} {
        allow read, write: if isLotteryAdmin();
      }
    }

    match /settings/{docId} {
      allow read: if isLotteryAdmin();
      allow write: if isLotteryAdmin();
    }

    match /meta/{docId} {
      allow read: if true;
      allow write: if isLotteryAdmin();
    }

    match /winners/{poolId} {
      allow read: if true;
      allow write: if isLotteryAdmin();
    }
  }
}
