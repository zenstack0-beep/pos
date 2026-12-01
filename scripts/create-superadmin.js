'use strict';
const crypto=require('node:crypto');
const {MongoClient}=require('mongodb');
const {resolveDbName}=require('../api/_db');

async function main(){
 const uri=String(process.env.MONGODB_URI||'').trim(), email=String(process.env.SA_EMAIL||'').trim().toLowerCase();
 if(!uri||!email.includes('@'))throw new Error('Set MONGODB_URI and SA_EMAIL.');
 const client=new MongoClient(uri,{serverSelectionTimeoutMS:8000});
 try{await client.connect();const dbName=resolveDbName(),database=client.db(dbName),admins=database.collection('superadmins');await admins.createIndex({email:1},{unique:true});const id=crypto.randomUUID();await admins.insertOne({id,email,role:'root',active:true,totp:null,mfaEnabled:false,recoveryHashes:[],failedLogins:0,lockedUntil:null,createdAt:new Date()});process.stdout.write(`Root super admin created in database "${dbName}". The deployed app must use this same MONGODB_DB. Run scripts/reset-superadmin-mfa.js to provision the authenticator before signing in.\n`);}
 finally{await client.close();}
}
main().catch(error=>{process.stderr.write(`${error.message}\n`);process.exitCode=1;});
