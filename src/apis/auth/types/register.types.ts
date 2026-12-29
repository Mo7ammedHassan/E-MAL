export interface IResponseUser {
  id: string;
  email: string;
  name: string;
  phoneNumber?: string;
}

export interface IRequestUser {
  email: string;
  password: string;
  name: string;
  phoneNumber?: string;
}
