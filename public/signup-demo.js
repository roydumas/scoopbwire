(() => {
 const form=document.querySelector('#signup-demo-form'),view=document.querySelector('#signup-form-view'),confirmation=document.querySelector('#signup-confirmation');
 if(!form||!view||!confirmation)return;
 const email=document.querySelector('#email'),phone=document.querySelector('#phone'),button=form.querySelector('button[type="submit"]');
 function selectMethod(){const sms=form.querySelector('input[name="method"]:checked')?.value==='sms';document.querySelector('#email-field').hidden=sms;email.required=!sms;email.disabled=sms;if(phone){document.querySelector('#phone-field').hidden=!sms;phone.required=sms;phone.disabled=!sms;}button.textContent=sms?'Continue with text message':'Continue with email';}
 for(const radio of form.querySelectorAll('input[name="method"]'))radio.addEventListener('change',selectMethod);
 selectMethod();
 form.addEventListener('submit',event=>{event.preventDefault();if(!form.reportValidity())return;const sms=phone&&!phone.disabled;document.querySelector('#confirmation-copy').textContent=sms?'In the finished experience, you’ll receive a verification code by text.':'In the finished experience, you’ll receive a sign-in link by email.';view.hidden=true;confirmation.hidden=false;document.querySelector('#demo-back').focus();});
 document.querySelector('#demo-back').addEventListener('click',()=>{confirmation.hidden=true;view.hidden=false;(phone&&!phone.disabled?phone:email).focus();});
})();
